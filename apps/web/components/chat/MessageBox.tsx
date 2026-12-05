"use client";

import type { MemoryLink, Todo } from "@thirdeye/contract";
import type { AgentsState } from "@thirdeye/contract/agents";
import type { FileRef } from "@thirdeye/contract/chat";
import type { InstalledTool } from "@thirdeye/contract/tools";
import Link from "next/link";
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import useSWR from "swr";
import { BrainIcon, ClipIcon, CloseIcon, DotsIcon, MicIcon, SendIcon, ShieldIcon, StopIcon } from "@/components/icons";
import { Menu, MenuItem } from "@/components/Menu";
import { Spinner } from "@/components/ui";
import { ACCESS_CHOICES, composerToken } from "@/lib/chat";
import { KEYS } from "@/lib/hooks";
import { ModelPicker } from "./ModelPicker";
import { useAttachments, useVoice } from "./useAttachments";
import type { ChatOptions } from "./useChat";

interface Props {
  draft: string;
  onDraft: (value: string) => void;
  onSend: (text: string, files: FileRef[]) => Promise<boolean>;
  options: ChatOptions;
  onOptions: (value: ChatOptions) => void;
  agents?: AgentsState;
  placeholder: string;
  compact?: boolean;
  retainedCount?: number;
  running: boolean;
  sending: boolean;
  history: string[];
  focusSignal?: number;
  pickModelSignal?: number;
  onStop: () => void;
  onNew: () => void;
  onKeys: () => void;
}

export function MessageBox({
  draft, onDraft, onSend, options, onOptions, agents, placeholder, compact, running, sending, history,
  focusSignal = 0, pickModelSignal = 0, retainedCount = 0, onStop, onNew, onKeys,
}: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [position, setPosition] = useState(0);
  const [chosen, setChosen] = useState(0);
  const [closedToken, setClosedToken] = useState("");
  const [modelSignal, setModelSignal] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [more, setMore] = useState(false);
  const [voiceHelp, setVoiceHelp] = useState(false);
  const browse = useRef<{ index: number; original: string } | null>(null);
  const dragCount = useRef(0);
  const suggestionId = useId();
  const voiceOn = !!agents?.features.voice;
  const attachments = useAttachments();
  const voice = useVoice(voiceOn, (said) => onDraft(draft.trimEnd() ? draft.trimEnd() + " " + said : said));
  const token = composerToken(draft, position);
  const activeToken = token && closedToken !== token.kind + token.value ? token : null;
  const mention = activeToken?.kind === "mention" ? activeToken.value : null;
  const todos = useSWR<Todo[]>(mention !== null ? KEYS.todos : null);
  const notes = useSWR<MemoryLink[]>(mention && mention.length > 1 ? "/memory/search?q=" + encodeURIComponent(mention) : null);
  const tools = useSWR<InstalledTool[]>(mention !== null ? "/tools" : null);
  const matches = (words: string) => words.toLocaleLowerCase().includes(mention?.toLocaleLowerCase() ?? "");
  const suggestions = activeToken?.kind === "command" ? [
    { id: "new", label: "/new", note: "Start a new chat", run: onNew },
    { id: "stop", label: "/stop", note: "Stop the current reply", run: onStop },
    { id: "model", label: "/model", note: "Choose a model and effort", run: () => { setMore(true); setModelSignal((count) => count + 1); } },
    { id: "help", label: "/help", note: "Show keyboard shortcuts", run: onKeys },
  ].filter((item) => item.id.startsWith(activeToken.value.toLocaleLowerCase())) : mention !== null ? [
    ...(todos.data ?? []).filter((todo) => matches(todo.title)).slice(0, 4).map((todo) => ({
      id: "todo:" + todo.id, label: todo.title, note: "To-do", text: "[" + todo.title + "](/todos?id=" + encodeURIComponent(todo.id) + ")",
    })),
    ...(notes.data ?? []).slice(0, 4).map((note) => ({
      id: "note:" + note.path, label: note.title, note: "Note", text: "[" + note.title + "](/memory?note=" + encodeURIComponent(note.path) + ")",
    })),
    ...(tools.data ?? []).filter((tool) => tool.enabled && matches(tool.manifest.name)).slice(0, 4).map((tool) => ({
      id: "tool:" + tool.id, label: tool.manifest.name, note: "Tool", text: "[" + tool.manifest.name + "](/tool/" + encodeURIComponent(tool.id) + ")",
    })),
  ] : [];
  const selected = Math.min(chosen, suggestions.length - 1);
  const uploading = attachments.items.some((file) => file.progress !== null || !!file.error);
  const canSend = (!agents || agents.features.chat || !!options.model) && !sending && !uploading &&
    voice.status !== "recording" && voice.status !== "transcribing" && voice.status !== "starting" &&
    (!!draft.trim() || !!attachments.items.length || retainedCount > 0);
  const access = ACCESS_CHOICES.find((choice) => choice.id === options.access) ?? ACCESS_CHOICES[0];

  useEffect(() => {
    if (focusSignal) field.current?.focus();
  }, [focusSignal]);

  useEffect(() => {
    if (pickModelSignal) setMore(true);
  }, [pickModelSignal]);

  useLayoutEffect(() => {
    const area = field.current;
    if (!area) return;
    area.style.height = "0";
    area.style.height = area.scrollHeight + "px";
  }, [draft]);

  function update(value: string, cursor: number) {
    browse.current = null;
    onDraft(value);
    setPosition(cursor);
    setChosen(0);
    setClosedToken("");
  }

  function choose(index: number) {
    const suggestion = suggestions[index];
    if (!activeToken || !suggestion) return;
    if ("run" in suggestion) {
      update(draft.slice(position), 0);
      suggestion.run();
      return;
    }
    const before = draft.slice(0, activeToken.start) + suggestion.text + " ";
    update(before + draft.slice(position), before.length);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(before.length, before.length);
    });
  }

  async function submit() {
    if (!canSend) return;
    const files = attachments.items.flatMap(({ saved }) => saved ? [saved] : []);
    const keys = attachments.items.map(({ key }) => key);
    if (await onSend(draft.trim(), files)) {
      attachments.remove(keys);
      browse.current = null;
      setPosition(0);
    }
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (activeToken && event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      setClosedToken(activeToken.kind + activeToken.value);
      return;
    }
    if (suggestions.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setChosen((index) => (Math.min(index, suggestions.length - 1) + (event.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (suggestions.length) choose(selected);
      else void submit();
      return;
    }
    const area = event.currentTarget;
    if (event.key === "ArrowUp" && (browse.current || (!area.selectionStart && !area.selectionEnd)) && history.length) {
      event.preventDefault();
      const current = browse.current ?? { index: history.length, original: draft };
      current.index = Math.max(0, current.index - 1);
      browse.current = current;
      onDraft(history[current.index]!);
      requestAnimationFrame(() => area.setSelectionRange(0, 0));
    } else if (event.key === "ArrowDown" && browse.current) {
      event.preventDefault();
      browse.current.index = Math.min(history.length, browse.current.index + 1);
      onDraft(history[browse.current.index] ?? browse.current.original);
      if (browse.current.index === history.length) browse.current = null;
      requestAnimationFrame(() => area.setSelectionRange(0, 0));
    }
  }

  const controls = (
    <>
      <button type="button" className="icon-btn" aria-label="Attach files" title="Attach files" onClick={() => fileInput.current?.click()}>
        <ClipIcon width={19} height={19} />
      </button>
      <button type="button" className="icon-btn chat-voice" data-recording={voice.status === "recording"}
        aria-label={voice.status === "recording" ? "Finish recording" : "Voice note"} title="Voice note"
        aria-expanded={!voiceOn ? voiceHelp : undefined}
        disabled={voice.status === "starting" || voice.status === "transcribing"}
        onClick={() => voiceOn ? void voice.toggle() : setVoiceHelp((current) => !current)}>
        {voice.status === "transcribing" ? <Spinner /> : <MicIcon width={19} height={19} />}
      </button>
      <ModelPicker agents={agents} value={options.model} effort={options.effort} side="top"
        onChange={(model, effort) => onOptions({ ...options, model, effort })} openSignal={modelSignal + pickModelSignal} />
      <div className="chat-access">
        <Menu label="Access mode" side="top" align="end" width="w-72" triggerClass="btn btn-quiet chat-access-trigger"
          trigger={<><ShieldIcon width={17} height={17} /><span className="truncate">{access.title}</span></>}>
          {(close) => ACCESS_CHOICES.map((choice) => (
            <MenuItem key={choice.id} active={options.access === choice.id} onClick={() => { onOptions({ ...options, access: choice.id }); close(); }}>
              <span><strong className="block font-medium">{choice.title}</strong><small className="block py-1 text-muted">{choice.detail}</small></span>
            </MenuItem>
          ))}
        </Menu>
      </div>
    </>
  );

  return (
    <form className="float chat-message-box" data-compact={!!compact} data-dragging={dragging} onSubmit={(event) => { event.preventDefault(); void submit(); }}
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        dragCount.current++;
        setDragging(true);
      }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDragLeave={() => { if (--dragCount.current <= 0) { dragCount.current = 0; setDragging(false); } }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        dragCount.current = 0;
        setDragging(false);
        attachments.attach([...event.dataTransfer.files]);
      }}>
      {dragging && <div className="chat-drop">Drop files to attach</div>}
      <input type="file" ref={fileInput} hidden multiple onChange={(event) => {
        attachments.attach([...(event.target.files ?? [])]);
        event.target.value = "";
      }} />
      {attachments.items.length > 0 && (
        <ul className="chat-attachments" aria-label="Attachments">
          {attachments.items.map((item) => (
            <li className="tile chat-attachment" key={item.key}>
              {item.preview ? <img src={item.preview} alt="" /> : <ClipIcon width={16} height={16} />}
              <span>
                <strong>{item.file.name}</strong>
                {item.progress !== null && <progress aria-label={"Uploading " + item.file.name} max={100} value={item.progress} />}
                {item.error && <small className="text-danger">{item.error}</small>}
              </span>
              {item.error && item.file.size <= 200 * 1024 * 1024 && <button type="button" className="chat-attach-retry" onClick={() => attachments.upload(item)}>Retry</button>}
              <button type="button" className="icon-btn" aria-label={"Remove " + item.file.name} onClick={() => attachments.remove([item.key])}><CloseIcon width={15} height={15} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="chat-editor">
        {activeToken && (
          <div className="menu chat-suggestions" role="listbox" id={suggestionId} aria-label={activeToken.kind === "mention" ? "Mention an item" : "Commands"}>
            {suggestions.map((option, index) => (
              <button type="button" key={option.id} id={suggestionId + index} role="option" aria-selected={selected === index}
                onMouseDown={(event) => event.preventDefault()} onClick={() => choose(index)}>
                <span>{option.label}</span><small>{option.note}</small>
              </button>
            ))}
            {!suggestions.length && <p>{activeToken.kind === "command" ? "No commands found" : "No matching to-dos, notes or tools"}</p>}
            {mention !== null && mention.length < 2 && <p>Type to find a note.</p>}
          </div>
        )}
        <textarea ref={field} rows={1} aria-label="Message" placeholder={placeholder} value={draft}
          aria-controls={activeToken ? suggestionId : undefined}
          aria-activedescendant={activeToken && selected >= 0 ? suggestionId + selected : undefined}
          onChange={(event) => update(event.target.value, event.target.selectionStart)}
          onSelect={(event) => setPosition(event.currentTarget.selectionStart)}
          onKeyDown={keyDown}
          onPaste={(event) => {
            const files = [...event.clipboardData.files];
            if (!files.length) return;
            if (!event.clipboardData.getData("text/plain")) event.preventDefault();
            attachments.attach(files);
          }} />
      </div>
      <div className="chat-editor-bar">
        {compact ? (
          <div className="chat-compact-controls">
            <button type="button" className="icon-btn" aria-label="Message options" aria-expanded={more} onClick={() => setMore(!more)}>
              <DotsIcon width={20} height={20} />
            </button>
            {more && <div className="chat-editor-tools" role="group" aria-label="Message options">{controls}</div>}
          </div>
        ) : <div className="chat-editor-tools">{controls}</div>}
        <div className="chat-editor-actions">
          {running && <button type="button" className="icon-btn bg-surface-2!" title="Stop (Esc)" aria-label="Stop" onClick={onStop}><StopIcon width={16} height={16} /></button>}
          <button type="submit" className="composer-send" aria-label={running ? "Queue message" : "Send message"} disabled={!canSend}>
            {sending ? <Spinner /> : <SendIcon width={21} height={21} />}
          </button>
        </div>
      </div>
      {voiceHelp && !voiceOn && <div className="chat-editor-note"><MicIcon width={16} height={16} /> <span>Connect a model that can hear recordings to use voice notes.</span><Link href="/settings#accounts">Connect</Link></div>}
      {voice.status === "recording" && <p className="chat-editor-note" role="status">Recording… Press the microphone to finish.</p>}
      {voice.status === "transcribing" && <p className="chat-editor-note" role="status">Writing out your voice note…</p>}
      {voice.problem && <p className="chat-editor-note text-danger" role="alert">{voice.problem}</p>}
      {agents && !agents.features.chat && !options.model && <div className="chat-editor-note"><BrainIcon width={16} height={16} /> <span>Connect an AI account to chat.</span> <Link href="/settings#accounts">Connect</Link></div>}
    </form>
  );
}
