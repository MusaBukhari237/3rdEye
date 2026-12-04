const { invoke } = window.__TAURI__.core;
const address = document.getElementById("address");
const status = document.getElementById("status");
const local = document.getElementById("local");
const connect = document.getElementById("connect");
let pending = false;

function update(message, busy) {
  status.textContent = message ?? "";
  status.classList.toggle("error", Boolean(message && !busy));
  local.disabled = connect.disabled = address.disabled = busy;
}

async function choose(command, args, message) {
  pending = true;
  update(message, true);
  try {
    await invoke(command, args);
  } catch (error) {
    update(String(error), false);
  } finally {
    pending = false;
  }
}

const refresh = () => invoke("get_setup").then((setup) => {
  if (!pending) update(setup.status, setup.busy);
  return setup;
}).catch(() => update("Could not read the desktop settings. Restart 3rdEye and try again.", false));

refresh().then((setup) => { if (setup && !address.value) address.value = setup.address; });
setInterval(() => { if (!pending) void refresh(); }, 500);

local.addEventListener("click", () => choose("choose_local", {}, "Starting the local server…"));
document.getElementById("remote").addEventListener("submit", (event) => {
  event.preventDefault();
  void choose("connect_server", { address: address.value }, "Checking the server…");
});
