import type { ReactNode, SVGProps } from "react";

function icon(paths: ReactNode) {
  return function Icon(props: SVGProps<SVGSVGElement>) {
    return (
      <svg
        viewBox="0 0 24 24"
        width="22"
        height="22"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        {...props}
      >
        {paths}
      </svg>
    );
  };
}

export const SunIcon = icon(
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4" />
  </>,
);
export const TodoIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="m8 12.3 2.7 2.7L16 9.5" />
  </>,
);
export const PlusIcon = icon(<path d="M12 5v14M5 12h14" />);
export const MinusIcon = icon(<path d="M5 12h14" />);
export const CaptureIcon = icon(
  <>
    <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
    <path d="M12 8v8M8 12h8" />
  </>,
);
export const BookIcon = icon(
  <path d="M12 6.5C10 5 7.2 4.6 4 5v13.5c3.2-.4 6 0 8 1.5 2-1.500 4.800-1.900 8-1.500V5c-3.200-.4-6 0-8 1.500Zm0 0V20" />,
);
export const ChatIcon = icon(<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.100A8 8 0 1 1 20 12Z" />);
export const SettingsIcon = icon(
  <>
    <path d="M12.2 2.500h-.4a1.900 1.900 0 0 0-1.900 1.900v.2c0 .680-.360 1.300-.950 1.640l-.400.240a1.900 1.900 0 0 1-1.900 0l-.140-.080a1.900 1.900 0 0 0-2.600.700l-.200.360a1.900 1.900 0 0 0 .690 2.590l.150.090c.590.340.950.970.950 1.650v.420c0 .680-.360 1.310-.950 1.650l-.150.090a1.900 1.900 0 0 0-.690 2.590l.200.360a1.900 1.900 0 0 0 2.600.700l.140-.080a1.900 1.900 0 0 1 1.900 0l.400.240c.590.340.950.960.950 1.640v.200a1.900 1.900 0 0 0 1.900 1.900h.400a1.900 1.900 0 0 0 1.900-1.900v-.200c0-.680.360-1.300.950-1.640l.400-.240a1.900 1.900 0 0 1 1.900 0l.140.080a1.900 1.900 0 0 0 2.600-.700l.200-.360a1.900 1.900 0 0 0-.690-2.590l-.150-.090a1.900 1.900 0 0 1-.950-1.650v-.420c0-.680.360-1.310.950-1.650l.150-.090a1.900 1.900 0 0 0 .690-2.590l-.200-.360a1.900 1.900 0 0 0-2.600-.700l-.140.080a1.900 1.900 0 0 1-1.900 0l-.400-.240a1.900 1.900 0 0 1-.950-1.640v-.200a1.900 1.900 0 0 0-1.900-1.900Z" />
    <circle cx="12" cy="12" r="3.100" />
  </>,
);
export const HeartIcon = icon(<path d="M12 20.500C6.500 16.600 3.200 13.300 3.200 9.300A4.800 4.800 0 0 1 8 4.500c1.700 0 3.200.9 4 2.300.8-1.400 2.300-2.300 4-2.300a4.800 4.800 0 0 1 4.800 4.800c0 4-3.300 7.300-8.800 11.200Z" />);
export const PlayIcon = icon(<path d="M8 5.200v13.600c0 .8.900 1.300 1.600.8l9.800-6.800a1 1 0 0 0 0-1.600L9.600 4.400c-.7-.5-1.600 0-1.600.8Z" fill="currentColor" />);
export const StopIcon = icon(<rect x="6" y="6" width="12" height="12" rx="3" fill="currentColor" />);
export const PauseIcon = icon(<path d="M8.500 6v12M15.500 6v12" strokeWidth="3.600" />);
export const MoreIcon = icon(<path d="m6 9.500 6 6 6-6" />);
export const UserIcon = icon(
  <>
    <circle cx="12" cy="8.200" r="4.200" />
    <path d="M4 20.500c.9-4 4-6 8-6s7.100 2 8 6" />
  </>,
);
export const PhoneIcon = icon(
  <>
    <rect x="6.500" y="2.500" width="11" height="19" rx="3" />
    <path d="M10.500 18.500h3" />
  </>,
);
export const KeysIcon = icon(
  <>
    <rect x="2.500" y="5.500" width="19" height="13" rx="3.500" />
    <path d="M6.500 9.500h.01M10.200 9.500h.01M13.800 9.500h.01M17.500 9.500h.01M8 14.500h8" />
  </>,
);
export const ShieldIcon = icon(<path d="M12 3 5 5.800v5.400c0 4.500 2.900 7.900 7 9.800 4.100-1.900 7-5.300 7-9.800V5.800L12 3Zm-3 8.800 2.200 2.200 4-4.200" />);
export const StarIcon = icon(<path d="m12 3.600 2.500 5.200 5.700.7-4.200 3.900 1.100 5.600L12 16.200 6.900 19l1.100-5.600-4.200-3.900 5.700-.7L12 3.600Z" />);
export const StoreIcon = icon(
  <>
    <rect x="3.500" y="3.500" width="7" height="7" rx="2.200" />
    <rect x="3.500" y="13.500" width="7" height="7" rx="2.200" />
    <rect x="13.500" y="13.500" width="7" height="7" rx="2.200" />
    <path d="M17 4v6M14 7h6" />
  </>,
);
export const SearchIcon = icon(
  <>
    <circle cx="11" cy="11" r="6.500" />
    <path d="m16 16 4.500 4.500" />
  </>,
);
export const CloseIcon = icon(<path d="M6 6l12 12M18 6 6 18" />);
export const CheckIcon = icon(<path d="m5 12.500 4.500 4.500L19 7.500" />);
export const BellIcon = icon(<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15L6 16.500ZM10 20.500a2.200 2.200 0 0 0 4 0" />);
export const SendIcon = icon(<path d="M12 19V5M5.500 11.500 12 5l6.500 6.500" />);
export const BackIcon = icon(<path d="M15 5l-7 7 7 7" />);
export const ChevronIcon = icon(<path d="m9 5 7 7-7 7" />);
export const TrashIcon = icon(<path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13" />);
export const ExternalIcon = icon(<path d="M14 5h5v5M19 5l-8 8M17 14v5H5V7h5" />);
export const ClipIcon = icon(<path d="M20 11.500 12.300 19.200a5 5 0 0 1-7-7l8-8a3.300 3.300 0 0 1 4.700 4.700l-8 8a1.700 1.700 0 0 1-2.400-2.400l7.200-7.200" />);
export const MicIcon = icon(
  <>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3" />
  </>,
);
export const SparkIcon = icon(<path d="M12 3.500c.8 5 3.500 7.700 8.500 8.500-5 .8-7.700 3.500-8.500 8.500-.8-5-3.500-7.700-8.500-8.500 5-.8 7.700-3.500 8.500-8.500Z" />);
export const MoonIcon = icon(<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500Z" />);
export const UndoIcon = icon(<path d="M8 5 4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3" />);
export const GridIcon = icon(
  <>
    <rect x="3.500" y="3.500" width="10" height="7" rx="2" />
    <rect x="16.500" y="3.500" width="4" height="7" rx="1.500" />
    <rect x="3.500" y="13.500" width="4" height="7" rx="1.500" />
    <rect x="10.500" y="13.500" width="10" height="7" rx="2" />
  </>,
);
export const BoardIcon = icon(
  <>
    <rect x="3.500" y="4" width="4.600" height="16" rx="1.800" />
    <rect x="9.800" y="4" width="4.600" height="11" rx="1.800" />
    <rect x="16" y="4" width="4.600" height="7" rx="1.800" />
  </>,
);
export const ListIcon = icon(<path d="M9 6h11M9 12h11M9 18h11M4.500 6h.01M4.500 12h.01M4.500 18h.01" />);
export const PulseIcon = icon(<path d="M3 12h4l2.500-6.500 4.500 13L16.500 12H21" />);
export const RepeatIcon = icon(<path d="M17 3.500 20 6.500l-3 3M20 6.500H8a4 4 0 0 0-4 4v1M7 20.500l-3-3 3-3M4 17.500h12a4 4 0 0 0 4-4v-1" />);
export const MailIcon = icon(
  <>
    <rect x="3" y="5" width="18" height="14" rx="3.500" />
    <path d="m4 8 8 5.500L20 8" />
  </>,
);
export const BrainIcon = icon(
  <>
    <circle cx="6" cy="7" r="2.500" />
    <circle cx="18" cy="6" r="2.500" />
    <circle cx="12" cy="17.500" r="2.500" />
    <path d="M8.500 6.800 15.500 6.200M7.200 9.200l3.600 6M16.900 8.300l-3.700 7" />
  </>,
);
export const InboxIcon = icon(<path d="M3.500 13.500 6 5.500h12l2.500 8v5h-17v-5Zm0 0H9a3 3 0 0 0 6 0h5.500" />);
export const DotsIcon = icon(<path d="M5.500 12h.01M12 12h.01M18.500 12h.01" strokeWidth="3" />);
export const PencilIcon = icon(<path d="m4 20 1-4.500L16 4.500a2.100 2.100 0 0 1 3 0l.5.500a2.100 2.100 0 0 1 0 3L8.500 19 4 20Z" />);
export const ImageIcon = icon(
  <>
    <rect x="3.500" y="4" width="17" height="16" rx="4" />
    <circle cx="9" cy="9.500" r="1.600" />
    <path d="m5 17.500 4.500-4 3 2.500 3.500-4 4 4.500" />
  </>,
);
export const FlameIcon = icon(<path d="M12 21c-4 0-6.500-2.700-6.500-6.200 0-4.300 4-5.800 4.500-11.300 4 2 5 5 4.700 7.500 1-.4 1.600-1.300 1.800-2.300 1.500 1.700 2 3.700 2 5.600C18.500 18.300 16 21 12 21Z" />);
export const FolderIcon = icon(<path d="M3.500 7.500a2 2 0 0 1 2-2h4l2 2.500h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9.500Z" />);
export const NoteIcon = icon(<path d="M6.500 3.500h7l5 5v10a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM13.500 3.500v5h5M8.500 13h7M8.500 16.500h4.500" />);

/* For tools. */
export const CalendarIcon = icon(
  <>
    <rect x="3.5" y="5" width="17" height="15.5" rx="4.500" />
    <path d="M3.500 10h17M8 2.800v4M16 2.800v4" />
  </>,
);
export const ClockIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5.300l3.300 2" />
  </>,
);
export const FocusIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="4.500" />
    <circle cx="12" cy="12" r=".6" fill="currentColor" />
  </>,
);
export const CodeIcon = icon(<path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.700 4.500l-3.400 15" />);
export const MoneyIcon = icon(
  <>
    <path d="M4 7.500A3 3 0 0 1 7 4.500h9.500a2 2 0 0 1 2 2v1.500" />
    <path d="M4 7.500v9a3 3 0 0 0 3 3h10.500a3 3 0 0 0 3-3V11a3 3 0 0 0-3-3H5a1 1 0 0 1-1-.500Z" />
    <path d="M16.300 13.800h.01" strokeWidth="2.800" />
  </>,
);
export const EndsIcon = icon(
  <>
    <path d="M20.500 11.500a8 8 0 0 1-11.600 7.100L4.500 19.500l1-4.100A8 8 0 0 1 12.800 3.600" />
    <path d="M9 11.500h.01M12.800 11.500h.01" strokeWidth="2.600" />
    <circle cx="18.500" cy="5.500" r="2.500" fill="currentColor" stroke="none" />
  </>,
);
export const GlobeIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.600 2.500 3.900 5.500 3.900 9s-1.300 6.500-3.900 9c-2.600-2.500-3.900-5.500-3.900-9S9.400 5.500 12 3Z" />
  </>,
);
export const HomeIcon = icon(<path d="m3.500 11 7.200-6.500a2 2 0 0 1 2.600 0L20.500 11M6 9v8.500a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V9" />);
export const PeopleIcon = icon(
  <>
    <circle cx="9" cy="8" r="3.700" />
    <path d="M2.800 19.500c.500-3.300 3-5.300 6.200-5.300s5.700 2 6.200 5.300M15.800 4.700a3.700 3.700 0 0 1 0 6.600M18 14.800c1.800.8 2.900 2.500 3.200 4.700" />
  </>,
);
export const ChartIcon = icon(<path d="M5 20v-7M12 20V4.500M19 20v-10" strokeWidth="2.600" />);
export const MusicIcon = icon(
  <>
    <path d="M9 17.500V6l10.500-2v11.500" />
    <circle cx="6.500" cy="17.500" r="2.500" />
    <circle cx="17" cy="15.500" r="2.500" />
  </>,
);
export const BagIcon = icon(<path d="M5.500 8h13l1 10a2 2 0 0 1-2 2.200h-11a2 2 0 0 1-2-2.200L5.500 8ZM8.500 10.500V7a3.500 3.500 0 0 1 7 0v3.500" />);
export const PlaneIcon = icon(<path d="m21 3-7.500 18-3.200-7.300L3 10.500 21 3ZM10.300 13.700 21 3" />);
