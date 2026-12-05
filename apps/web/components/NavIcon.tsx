import type { SVGProps } from "react";
import {
  BackIcon, BagIcon, BellIcon, BookIcon, BrainIcon, CalendarIcon, CaptureIcon, ChartIcon, ChatIcon, CheckIcon, ChevronIcon, ClipIcon, ClockIcon, CloseIcon, CodeIcon, DotsIcon, EndsIcon, ExternalIcon, FlameIcon, FocusIcon, FolderIcon, GlobeIcon,
  GridIcon, HeartIcon, HomeIcon, ImageIcon, InboxIcon, KeysIcon, ListIcon, MailIcon, MicIcon, MoneyIcon, MoonIcon, MoreIcon, MusicIcon, NoteIcon, PauseIcon, PencilIcon, PeopleIcon, PhoneIcon,
  PlaneIcon, PlayIcon, PlusIcon, PulseIcon, RepeatIcon, SearchIcon, SendIcon, SettingsIcon, ShieldIcon, SparkIcon, StarIcon, StopIcon, SunIcon, TodoIcon, TrashIcon,
  UndoIcon, UserIcon,
} from "./icons";

/** Icon names tools can use in tool.json, plus the built-in pages. The list is in docs/TOOLS.md. */
const ICONS = {
  today: SunIcon, todos: TodoIcon, memory: BrainIcon, chat: SparkIcon, capture: InboxIcon, mail: MailIcon, book: BookIcon, "book-open": BookIcon, message: ChatIcon,
  note: NoteIcon, folder: FolderIcon, pulse: PulseIcon, heart: HeartIcon, flame: FlameIcon, repeat: RepeatIcon, list: ListIcon, plus: CaptureIcon,
  calendar: CalendarIcon, clock: ClockIcon, focus: FocusIcon, code: CodeIcon, money: MoneyIcon, "loose-ends": EndsIcon, globe: GlobeIcon, home: HomeIcon,
  people: PeopleIcon, person: UserIcon, chart: ChartIcon, music: MusicIcon, bag: BagIcon, plane: PlaneIcon, phone: PhoneIcon, image: ImageIcon, mic: MicIcon,
  star: StarIcon, bell: BellIcon, search: SearchIcon, shield: ShieldIcon, keys: KeysIcon, pencil: PencilIcon, grid: GridIcon, sun: SunIcon, spark: SparkIcon,
  close: CloseIcon, check: CheckIcon, send: SendIcon, open: ExternalIcon, more: DotsIcon, down: MoreIcon, next: ChevronIcon, back: BackIcon, play: PlayIcon,
  pause: PauseIcon, stop: StopIcon, trash: TrashIcon, undo: UndoIcon, settings: SettingsIcon, add: PlusIcon, clip: ClipIcon, moon: MoonIcon,
} as const;
export type IconName = keyof typeof ICONS;

/** `name` is one of ours, or the address of a tool's own icon (drawn as a mask, so it takes the text colour). */
export function NavIcon({ name, src, ...props }: { name: string; src?: string } & SVGProps<SVGSVGElement>) {
  if (src) {
    const mask = `url(${JSON.stringify(src)}) center/contain no-repeat`;
    return <span aria-hidden="true" className="inline-block bg-current" style={{ width: Number(props.width ?? 22), height: Number(props.height ?? 22), mask, WebkitMask: mask }} />;
  }
  const Icon = ICONS[name as IconName] ?? CaptureIcon;
  return <Icon {...props} />;
}
