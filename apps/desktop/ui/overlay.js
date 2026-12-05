const { invoke } = window.__TAURI__.core;
const byId = (id) => document.getElementById(id);
const kind = location.hash.slice(1);
byId(kind).hidden = false;

if (kind === "recorder") {
  const status = byId("record-status");
  const pause = byId("pause");
  const stop = byId("stop");
  const icons = { pause: pause.innerHTML, go: '<svg viewBox="0 0 24 24"><path d="M8 5.500v13l10-6.500z" fill="currentColor"/></svg>' };
  const places = [...document.querySelectorAll("[data-to]")];
  let destination = "capture";
  const choose = (place) => {
    destination = place;
    for (const button of places) button.setAttribute("aria-pressed", String(button.dataset.to === place));
  };
  // Your choice is kept for next time.
  for (const button of places) button.addEventListener("click", () => {
    choose(button.dataset.to);
    void invoke("recorder_default", { destination }).catch(() => {});
  });

  // The last seconds of sound, moving to the left.
  const canvas = byId("wave");
  const levels = [];
  function drawWave(level) {
    const ratio = devicePixelRatio;
    const width = canvas.clientWidth * ratio;
    const height = canvas.clientHeight * ratio;
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const step = 5 * ratio;
    levels.push(level);
    while (levels.length > width / step) levels.shift();
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, width, height);
    context.lineWidth = 2.5 * ratio;
    context.lineCap = "round";
    context.strokeStyle = getComputedStyle(canvas).color;
    levels.forEach((value, i) => {
      const x = width - (levels.length - i) * step + step / 2;
      const half = Math.max(1.2 * ratio, value * height * 0.46);
      context.globalAlpha = 0.25 + 0.75 * (i / levels.length);
      context.beginPath();
      context.moveTo(x, height / 2 - half);
      context.lineTo(x, height / 2 + half);
      context.stroke();
    });
  }
  let recorder;
  let stream;
  let audio;
  let meter;
  let seconds;
  let tick;
  let active = false;
  let finishing = false;
  let chunks = Promise.resolve();
  let firstWriteError;
  let startedAt = 0;
  let elapsed = 0;

  function showPaused(paused) {
    byId("recorder").toggleAttribute("data-paused", paused);
    pause.innerHTML = paused ? icons.go : icons.pause;
    pause.title = paused ? "Go on" : "Pause";
    pause.setAttribute("aria-label", pause.title);
  }

  function cleanup() {
    clearInterval(tick);
    stream?.getTracks().forEach((track) => track.stop());
    void audio?.close();
    stream = audio = meter = undefined;
    pause.disabled = stop.disabled = true;
  }

  async function start() {
    if (active || finishing) return;
    active = true;
    firstWriteError = undefined;
    status.textContent = "Opening the microphone";
    byId("time").value = "0:00";
    levels.length = 0;
    drawWave(0);
    showPaused(false);
    let reserved = false;
    try {
      const prefs = await invoke("overlay_state");
      choose(prefs.destination);
      await invoke("recording_start");
      reserved = true;
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } });
      if (!active || finishing) {
        cleanup();
        return;
      }
      const format = "audio/webm;codecs=opus";
      if (!MediaRecorder.isTypeSupported(format)) throw new Error("This browser cannot record Opus audio.");
      recorder = new MediaRecorder(stream, { mimeType: format, audioBitsPerSecond: 64_000 });
      chunks = Promise.resolve();
      recorder.addEventListener("dataavailable", ({ data }) => {
        if (!data.size) return;
        chunks = chunks.then(async () => {
          if (firstWriteError) return;
          await invoke("recording_chunk", new Uint8Array(await data.arrayBuffer()));
        }).catch((error) => {
          firstWriteError ??= String(error);
          status.textContent = firstWriteError;
        });
      });
      recorder.addEventListener("error", () => {
        status.textContent = "The microphone stopped. Save what you recorded.";
        void finish(true);
      });
      recorder.start(400);
      elapsed = 0;
      startedAt = performance.now();
      audio = new AudioContext();
      meter = audio.createAnalyser();
      meter.fftSize = 256;
      audio.createMediaStreamSource(stream).connect(meter);
      void audio.resume().catch(() => {});
      const samples = new Uint8Array(meter.fftSize);
      tick = setInterval(() => {
        seconds = Math.floor((elapsed + (startedAt ? performance.now() - startedAt : 0)) / 1000);
        byId("time").value = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
        if (!startedAt || !meter) return;
        meter.getByteTimeDomainData(samples);
        const rms = Math.sqrt(samples.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0) / samples.length);
        drawWave(Math.min(1, rms * 6));
      }, 80);
      status.textContent = "";
      pause.disabled = stop.disabled = false;
    } catch (error) {
      cleanup();
      active = false;
      if (reserved) await invoke("recording_finish", { keep: false, destination }).catch(() => {});
      status.textContent = error?.name === "NotAllowedError" ? "Allow microphone access in Windows, then try again." :
        error?.name === "NotFoundError" ? "Connect a microphone and try again." : String(error?.message ?? error);
      await invoke("recorder_error", { message: status.textContent }).catch(() => {});
    }
  }

  async function finish(keep) {
    if (finishing) return;
    finishing = true;
    active = false;
    try {
      if (recorder && recorder.state !== "inactive") {
        await new Promise((resolve) => {
          recorder.addEventListener("stop", resolve, { once: true });
          recorder.stop();
        });
      }
      await chunks;
      cleanup();
      await invoke("recording_finish", { keep, destination });
      recorder = undefined;
    } catch (error) {
      status.textContent = String(error);
      stop.disabled = !keep;
    } finally {
      finishing = false;
    }
  }

  pause.addEventListener("click", () => {
    if (recorder?.state === "recording") {
      recorder.pause();
      elapsed += performance.now() - startedAt;
      startedAt = 0;
      showPaused(true);
    } else if (recorder?.state === "paused") {
      recorder.resume();
      startedAt = performance.now();
      showPaused(false);
    }
  });
  stop.addEventListener("click", () => void finish(true));
  byId("cancel").addEventListener("click", () => void finish(false));
  window.addEventListener("thirdeye-record", () => void start());
  void start();
}

if (kind === "clipboard") {
  byId("send-clipboard").addEventListener("click", () => void invoke("clipboard_send", { send: true }).catch(() => {}));
  byId("close-clipboard").addEventListener("click", () => void invoke("clipboard_send", { send: false }));
}

if (kind === "quick") {
  const content = byId("quick-text");
  const status = byId("quick-status");
  byId("quick").querySelector("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = byId("quick").querySelector("[type=submit]");
    submit.disabled = true;
    try {
      await invoke("desktop_capture", { text: content.value });
      content.value = "";
      status.textContent = "";
    } catch (error) { status.textContent = String(error); }
    finally { submit.disabled = false; }
  });
  const cancel = () => void invoke("dismiss_quick");
  byId("cancel-quick").addEventListener("click", cancel);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") cancel();
    // Enter sends, Shift and Enter makes a new line. Like the box in the app.
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      byId("quick").querySelector("form").requestSubmit();
    }
  });
  window.addEventListener("thirdeye-quick", () => content.focus());
  content.focus();
}

if (kind === "screenshot") {
  const surface = byId("screenshot");
  const bitmap = byId("desktop-image");
  const selection = byId("selection");
  const status = byId("shot-status");
  const text = byId("shot-text");
  let start;
  let region;
  let objectUrl;
  let pending = false;

  function selectionAt(event) {
    if (!start) return;
    const x = Math.min(1, Math.max(0, event.clientX / innerWidth));
    const y = Math.min(1, Math.max(0, event.clientY / innerHeight));
    region = [Math.min(start[0], x), Math.min(start[1], y), Math.max(start[0], x), Math.max(start[1], y)];
    selection.hidden = false;
    byId("shot-hint").hidden = true;
    selection.style.left = `${region[0] * 100}%`;
    selection.style.top = `${region[1] * 100}%`;
    selection.style.width = `${(region[2] - region[0]) * 100}%`;
    selection.style.height = `${(region[3] - region[1]) * 100}%`;
    byId("region").disabled = selection.offsetWidth < 6 || selection.offsetHeight < 6;
  }

  async function preview() {
    region = start = undefined;
    selection.hidden = true;
    byId("shot-hint").hidden = false;
    byId("region").disabled = true;
    status.hidden = true;
    text.value = "";
    try {
      const prefs = await invoke("overlay_state");
      byId("window").disabled = !prefs.window_capture;
      const bytes = await invoke("screenshot_preview");
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
      bitmap.src = objectUrl;
    } catch (error) {
      status.hidden = false;
      status.textContent = String(error);
    }
  }

  surface.addEventListener("pointerdown", (event) => {
    if (event.button || event.target.closest("form")) return;
    start = [event.clientX / innerWidth, event.clientY / innerHeight];
    surface.setPointerCapture(event.pointerId);
    selectionAt(event);
  });
  surface.addEventListener("pointermove", selectionAt);
  surface.addEventListener("pointerup", (event) => { selectionAt(event); start = undefined; });
  surface.addEventListener("pointercancel", () => { start = undefined; });
  byId("shot-toolbar").addEventListener("submit", (event) => event.preventDefault());

  async function save(mode) {
    if (pending) return;
    pending = true;
    try { await invoke("screenshot_finish", { mode, region: region ?? null, text: text.value }); }
    catch (error) { status.hidden = false; status.textContent = String(error); }
    finally { pending = false; }
  }
  for (const mode of ["region", "window", "full"]) byId(mode).addEventListener("click", () => void save(mode));
  byId("cancel-shot").addEventListener("click", () => void save("cancel"));
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") void save("cancel");
    if (event.key === "Enter" && region && !byId("region").disabled) void save("region");
  });
  window.addEventListener("thirdeye-screenshot", () => void preview());
  void preview();
}
