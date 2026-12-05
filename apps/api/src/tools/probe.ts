import { lookup } from "node:dns";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { TLSSocket } from "node:tls";
import { isPrivateAddress } from "../web/web.js";

type Result = { status: number; ms: number; certificate_until: string; problem: string };
const lookupPublic: LookupFunction = (name, options, callback) => {
  lookup(name, { all: true, family: options.family as 0 | 4 | 6 | undefined }, (error, answers) => {
    if (error) return callback(error, "", 0);
    if (!answers.length || answers.some(({ address }) => isPrivateAddress(address))) {
      return callback(new Error("Use a public website address."), "", 0);
    }
    if (options.all) return callback(null, answers);
    callback(null, answers[0]!.address, answers[0]!.family);
  });
};

export async function probeSite(value: string, outer: AbortSignal): Promise<Result> {
  const url = new URL(value);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || (isIP(host) && isPrivateAddress(host))) {
    throw new Error("Use a public http or https address.");
  }
  const secure = url.protocol === "https:";
  const signal = AbortSignal.any([outer, AbortSignal.timeout(7000)]);
  const start = performance.now();
  return new Promise((resolve) => {
    const request = (secure ? https : http)(url, { method: "HEAD", lookup: lookupPublic, agent: false, signal }, (response) => {
      const socket = response.socket as TLSSocket;
      const expiry = secure ? socket.getPeerCertificate()?.valid_to : "";
      const status = response.statusCode ?? 0;
      response.resume();
      resolve({ status, ms: Math.max(1, Math.round(performance.now() - start)),
        certificate_until: expiry && Number.isFinite(Date.parse(expiry)) ? new Date(expiry).toISOString() : "",
        problem: status >= 500 ? `The site answered ${status}.` : "" });
    });
    request.on("error", (error: NodeJS.ErrnoException) => {
      resolve({ status: 0, ms: 0, certificate_until: "",
        problem: error.code === "CERT_HAS_EXPIRED" ? "The site's certificate has expired." : "The site did not answer." });
    });
    request.end();
  });
}
