// Run from the repository: node docker/test-vault-sync.mjs [--relay] [--project=thirdeye-sync-test-name]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const project = process.argv.find((arg) => arg.startsWith("--project="))?.slice(10) ?? `thirdeye-sync-test-${randomUUID().slice(0, 8)}`;
assert.match(project, /^thirdeye-(?:sync-test|backend-qa)-[a-z0-9-]+$/);
const directory = mkdtempSync(path.join(tmpdir(), "thirdeye-sync-qa-"));
const relay = process.argv.includes("--relay");
const envFile = path.join(directory, "empty.env");
const override = path.join(directory, "test.yaml");
writeFileSync(envFile, "");
writeFileSync(override, `
services:
  thirdeye:
    image: ${project}-standalone
    build:
      context: .
      dockerfile: Dockerfile.standalone
    ports: !reset []
  peer:
    profiles: [vault-sync]
    image: ${project}-syncthing
    environment:
      SYNCTHING_PC_DEVICE_ID: \${PEER_DEVICE:-}
      SYNCTHING_FOLDER_ID: \${SYNCTHING_FOLDER_ID:-}
    volumes:
      - peer-config:/var/syncthing
      - peer-vault:/vault
    ${relay ? "networks: [isolated-peer]" : ""}
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:8384/rest/noauth/health >/dev/null"]
      interval: 2s
      timeout: 3s
      retries: 10
  ${relay ? `
  relay:
    profiles: [vault-sync]
    image: syncthing/relaysrv:2.1.6
    command: ["-listen=:22067", "-pools=", "-status-srv="]
    networks: [default, isolated-peer]
    volumes:
      - relay-state:/var/strelaysrv
    healthcheck:
      test: ["CMD-SHELL", "nc -z localhost 22067"]
      interval: 2s
      timeout: 3s
      retries: 10
  ` : ""}
networks:
  isolated-peer:
volumes:
  peer-config:
  peer-vault:
  relay-state:
`);
const env = {
  ...process.env, COMPOSE_PROFILES: "", APP_PASSWORD: randomUUID(), APP_PASSWORD_HASH: "",
  PUBLIC_ORIGIN: "", PUBLIC_URL: "", TRUSTED_PROXIES: "",
  SECRETS_KEY: "", VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "", VAPID_SUBJECT: "", GEMINI_API_KEY: "",
  SYNCTHING_PC_DEVICE_ID: "", SYNCTHING_FOLDER_ID: "", PEER_DEVICE: "",
};
const base = ["compose", "--env-file", envFile, "-p", project, "-f", path.join(root, "docker-compose.yml"), "-f", override];
const prebuilt = process.argv.includes("--prebuilt");
const commands = [];

function docker(parameters, timeout = 55_000) {
  const result = spawnSync("docker", parameters, { cwd: root, env, encoding: "utf8", timeout });
  if (result.error || result.status !== 0) {
    throw new Error(`docker ${parameters.filter((arg) => arg.length < 150).join(" ")} failed\n${result.stdout ?? ""}\n${result.stderr ?? ""}`,
      { cause: result.error });
  }
  return result.stdout.trim();
}
const compose = (...parameters) => docker([...base, ...parameters]);
const sync = (...parameters) => compose("--profile", "vault-sync", ...parameters);
const inContainer = (service, ...parameters) => sync("exec", "-T", service, ...parameters);

async function until(check, message, maxMs) {
  const deadline = Date.now() + maxMs;
  let last;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      last = error;
    }
    await delay(1200);
  }
  throw new Error(message, { cause: last });
}

function status(service) {
  return JSON.parse(inContainer(service, "python3", "-c", `
import json, urllib.request, xml.etree.ElementTree as ET
root = ET.parse('/var/syncthing/config/config.xml')
key = root.findtext('gui/apikey')
req = urllib.request.Request('http://127.0.0.1:8384/rest/system/connections', headers={'X-API-Key': key})
with urllib.request.urlopen(req, timeout=3) as response:
    data = json.load(response)['connections']
print(json.dumps([{'connected': peer['connected'], 'type': peer.get('type', '')} for peer in data.values()]))
`));
}

function testRelay(service, device) {
  // In this optional test the device IDs and folder still come from the entrypoint.
  // Use a local relay on both networks to isolate transport from public discovery timing.
  inContainer(service, "python3", "-c", `
import json, urllib.request, xml.etree.ElementTree as ET
key = ET.parse('/var/syncthing/config/config.xml').findtext('gui/apikey')
relay = 'relay://relay:22067'
changes = {
    'options': {'listenAddresses': [relay], 'localAnnounceEnabled': False, 'globalAnnounceEnabled': False},
    'devices/' + ${JSON.stringify(device)}: {'addresses': [relay]},
}
for endpoint, patch in changes.items():
    target = 'http://127.0.0.1:8384/rest/config/' + endpoint
    request = urllib.request.Request(target, data=json.dumps(patch).encode(), method='PATCH',
                                     headers={'X-API-Key': key, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(request, timeout=3):
        pass
`);
}

function api(method, url, body, expected = 200) {
  const answer = inContainer("thirdeye", "node", "--input-type=module", "-e", `
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
const { sessionSecret } = JSON.parse(await readFile('/data/server-secrets.json', 'utf8'));
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const body = encode({ alg: 'HS256' }) + '.' + encode({ sub: 'me', iat: now, exp: now + 60 });
const session = body + '.' + createHmac('sha256', sessionSecret).update(body).digest('base64url');
const origin = 'http://127.0.0.1:4321';
const response = await fetch(origin + '/api/proxy' + ${JSON.stringify(url)}, {
  method: ${JSON.stringify(method)},
  headers: { cookie: 'thirdeye_session=' + session, origin, 'content-type': 'application/json' },
  ${body === undefined ? "" : `body: JSON.stringify(${JSON.stringify(body)}),`}
});
if (response.status !== ${expected}) throw new Error('HTTP ' + response.status + ': ' + await response.text());
console.log(JSON.stringify(await response.json()));
`);
  return JSON.parse(answer);
}

try {
  assert.deepEqual(compose("config", "--services").split(/\r?\n/).sort(), ["thirdeye"]);
  if (!prebuilt) docker([...base, "--profile", "vault-sync", "build", "thirdeye", "syncthing"], 300_000);
  compose("up", "-d", "--wait", "--wait-timeout", "40", "--no-build", "thirdeye");
  commands.push("3rdEye started with vault-sync off");
  api("PUT", "/settings", { "heartbeat.enabled": false });
  assert.equal(compose("ps", "--services"), "thirdeye");

  const id = (service) => {
    const output = sync("run", "--rm", "--no-deps", "-T", service);
    const device = /3rdEye Syncthing device ID: ([A-Z2-7-]+)/.exec(output)?.[1];
    assert.match(device ?? "", /^(?:[A-Z2-7]{7}-){7}[A-Z2-7]{7}$/);
    return device;
  };
  const pcDevice = id("peer");
  const serverDevice = id("syncthing");
  env.SYNCTHING_PC_DEVICE_ID = pcDevice;
  env.PEER_DEVICE = serverDevice;
  env.SYNCTHING_FOLDER_ID = "vault-qa";
  sync("up", "-d", "--wait", "--wait-timeout", "40", "--no-build", "thirdeye", "syncthing", "peer", ...(relay ? ["relay"] : []));
  console.log(`Both real Syncthing peers started. Pairing over ${relay ? "separate Docker networks" : "the test network"}.`);
  for (const service of ["syncthing", "peer"]) {
    assert.equal(inContainer(service, "id", "-u"), "1000");
    assert.equal(inContainer(service, "id", "-g"), "1000");
    const container = sync("ps", "-q", service);
    const ports = JSON.parse(docker(["inspect", "--format", "{{json .HostConfig.PortBindings}}", container]));
    assert.equal(Object.keys(ports ?? {}).length, 0);
    const controls = inContainer(service, "python3", "-c", `
import xml.etree.ElementTree as ET
root = ET.parse('/var/syncthing/config/config.xml')
print(root.findtext('gui/address'), root.findtext('options/urAccepted'), root.findtext('options/relaysEnabled'))
`);
    assert.equal(controls, "127.0.0.1:8384 -1 true");
  }
  if (relay) {
    testRelay("syncthing", pcDevice);
    testRelay("peer", serverDevice);
  }
  await until(() => status("syncthing").some(({ connected, type }) => connected && (!relay || /relay/i.test(type))),
    "The two devices did not connect", relay ? 120_000 : 55_000);
  commands.push(`paired without published ports (${status("syncthing").find(({ connected }) => connected).type})`);
  console.log(commands.at(-1));

  const fromApi = api("PUT", "/memory/note", { path: "Server-to-peer.md", content: "# Server to peer" });
  await until(() => inContainer("peer", "cat", "/vault/Server-to-peer.md") === fromApi.content,
    "The API's note did not reach the peer", 40_000);
  inContainer("peer", "sh", "-c", "printf '# Peer to server' > /vault/Peer-to-server.md");
  await until(() => inContainer("thirdeye", "git", "--git-dir=/data/vault-history", "log", "-1", "--format=%an", "--", "Peer-to-server.md") === "external",
    "The peer note did not reach the API's periodic external history scan", 45_000);
  assert.equal(api("GET", "/memory/note?path=Peer-to-server.md").content, "# Peer to server");
  assert.equal(inContainer("thirdeye", "stat", "-c", "%u:%g", "/vault/Peer-to-server.md"), "1000:1000");
  commands.push("note synced both ways and the API recorded the peer's edit in Git");

  inContainer("syncthing", "sh", "-c", "mkdir -p /vault/.git /vault/.opencode && touch /vault/.git/ignored.md /vault/.opencode/ignored.md /vault/ignored.tmp && printf conflict > /vault/Server-to-peer.sync-conflict-20261204-173000-ABCDEF2.md");
  await delay(4000);
  const conflict = "Server-to-peer.sync-conflict-20261204-173000-ABCDEF2.md";
  assert.ok(!api("GET", "/memory/tree").some(({ path }) => path === conflict || path === ".stfolder"));
  api("GET", "/memory/note?path=" + conflict, undefined, 400);
  inContainer("peer", "sh", "-c", "test ! -e /vault/.git/ignored.md && test ! -e /vault/.opencode/ignored.md && test ! -e /vault/ignored.tmp");
  console.log(`Vault sync smoke passed. ${commands.join(". ")}. Conflicts and temporary files were excluded.`);
} catch (error) {
  try {
    console.error(sync("logs", "--tail=18", "syncthing", "peer", ...(relay ? ["relay"] : [])));
  } catch {}
  throw error;
} finally {
  try {
    sync("down", "--volumes", "--remove-orphans", ...(prebuilt ? [] : ["--rmi", "local"]));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
