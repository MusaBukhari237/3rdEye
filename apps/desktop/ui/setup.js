const { invoke } = window.__TAURI__.core;
const byId = (id) => document.getElementById(id);
const main = document.querySelector("main");
const address = byId("address");
const remote = byId("remote");
const existing = byId("existing");

/** What a first start feels like from the outside. The last one stays until it is done. */
const LOCAL = ["Waking up", "Making room for your notes", "Looking for your AIs", "Almost there"];
const REMOTE = ["Looking for it", "Saying hello"];
let words = LOCAL;
let pending = false;
let busy = false;
let since = 0;

function show(message, working) {
  if (working && !busy) since = performance.now();
  busy = working;
  main.toggleAttribute("data-busy", working);
  byId("choices").hidden = working;
  byId("progress").hidden = !working;
  byId("status").hidden = working || !message;
  if (!working) byId("status").textContent = message ?? "";
}
setInterval(() => {
  if (busy) byId("doing").textContent = words[Math.min(words.length - 1, Math.floor((performance.now() - since) / 2600))];
}, 200);

async function choose(command, args, steps) {
  pending = true;
  words = steps;
  show("", true);
  try {
    await invoke(command, args);
  } catch (error) {
    show(String(error), false);
  } finally {
    pending = false;
  }
}
function openRemote(open) {
  remote.hidden = !open;
  existing.setAttribute("aria-expanded", String(open));
  if (open) address.focus();
}

const refresh = () => invoke("get_setup").then((setup) => {
  if (!pending) show(setup.status, setup.busy);
  return setup;
}).catch(() => show("3rdEye couldn't read its settings. Close it and open it again.", false));

void refresh().then((setup) => {
  if (!setup?.address || address.value) return;
  address.value = setup.address;
  openRemote(true);
});
setInterval(() => { if (!pending) void refresh(); }, 500);

byId("local").addEventListener("click", () => choose("choose_local", {}, LOCAL));
existing.addEventListener("click", () => openRemote(remote.hidden));
remote.addEventListener("submit", (event) => {
  event.preventDefault();
  void choose("connect_server", { address: address.value }, REMOTE);
});

// The eye follows you, drifts when you rest, and blinks now and then.
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const eye = document.querySelector(".eye");
  const look = byId("look");
  const at = { x: 0, y: 0 };
  let target = { x: 0, y: 0 };
  let moved = 0;
  addEventListener("pointermove", (event) => {
    const box = eye.getBoundingClientRect();
    const dx = event.clientX - (box.left + box.width / 2);
    const dy = event.clientY - (box.top + box.height / 2);
    const far = Math.hypot(dx, dy) || 1;
    const pull = Math.min(1, far / (box.width * 1.4)) * 40;
    target = { x: (dx / far) * pull, y: (dy / far) * pull };
    moved = performance.now();
  });
  const draw = (time) => {
    if (time - moved > 2500) target = { x: Math.sin(time / 1700) * 20, y: Math.cos(time / 2300) * 16 };
    at.x += (target.x - at.x) * 0.09;
    at.y += (target.y - at.y) * 0.09;
    look.style.transform = `translate(${at.x}px, ${at.y}px)`;
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}
