import React from "react";

interface IconProps {
  className?: string;
}

export const HomeFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <path
      d="M3.5 10.6L11.2 4.1a1.25 1.25 0 0 1 1.6 0l7.7 6.5a1 1 0 0 1 .35.76V19.5A1.5 1.5 0 0 1 19.35 21H4.65a1.5 1.5 0 0 1-1.5-1.5v-8.14a1 1 0 0 1 .35-.76z"
      fill="#F59E0B"
    />
    <path
      d="M2.4 11.4L11.15 3.9a1.3 1.3 0 0 1 1.7 0l8.75 7.5a.85.85 0 0 1-1.1 1.3L12 5.45 3.5 12.7a.85.85 0 1 1-1.1-1.3z"
      fill="#EA580C"
    />
    <rect x="9.5" y="13.2" width="5" height="7.8" rx="1" fill="#FEF3C7" />
  </svg>
);

export const PinFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <path
      d="M14.8 3.6l5.6 5.6a1 1 0 0 1-.4 1.65l-3.1.95-3.3 3.3.5 3.3a.8.8 0 0 1-1.35.7L9.5 15.85 4.3 21.05a.75.75 0 1 1-1.05-1.05l5.2-5.2-3.25-3.25a.8.8 0 0 1 .7-1.35l3.3.5 3.3-3.3.95-3.1a1 1 0 0 1 1.35-.7z"
      fill="#0EA5E9"
    />
    <path d="M14.8 3.6l5.6 5.6-2.4.75-3.95-3.95.75-2.4z" fill="#0284C7" />
  </svg>
);

export const DesktopFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <rect x="2.5" y="4" width="19" height="13.5" rx="2.2" fill="#0EA5E9" />
    <rect x="4" y="5.5" width="16" height="10.5" rx="1.2" fill="#38BDF8" />
    <circle cx="6.2" cy="7.7" r="0.9" fill="#E0F2FE" />
    <circle cx="6.2" cy="10.3" r="0.9" fill="#E0F2FE" />
    <rect x="9" y="18.2" width="6" height="1.6" rx="0.8" fill="#64748B" />
    <rect x="7" y="19.5" width="10" height="1.4" rx="0.7" fill="#94A3B8" />
  </svg>
);

export const DownloadsFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <circle cx="12" cy="12" r="9.5" fill="#10B981" fillOpacity="0.14" />
    <path
      d="M12 4.5v10.2m0 0l-4-4m4 4l4-4"
      stroke="#059669"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M6.5 18.5h11"
      stroke="#10B981"
      strokeWidth="2.1"
      strokeLinecap="round"
    />
  </svg>
);

export const DocumentsFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <path
      d="M6 3.5h8l5 5v12a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20.5v-15.5A1.5 1.5 0 0 1 6.5 3.5z"
      fill="#64748B"
    />
    <path d="M14 3.5v4a1 1 0 0 0 1 1h4l-5-5z" fill="#94A3B8" />
    <rect x="7.8" y="11" width="8.4" height="1.5" rx="0.75" fill="#F1F5F9" />
    <rect x="7.8" y="14.2" width="8.4" height="1.5" rx="0.75" fill="#F1F5F9" />
    <rect x="7.8" y="17.4" width="5.5" height="1.5" rx="0.75" fill="#F1F5F9" />
  </svg>
);

export const PicturesFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <rect x="3" y="4.5" width="18" height="15" rx="2.4" fill="#3B82F6" />
    <circle cx="8.3" cy="9.2" r="1.7" fill="#FEF08A" />
    <path
      d="M4.5 17.5l4.6-4.7a1 1 0 0 1 1.4 0l2.4 2.4 2.8-3.1a1 1 0 0 1 1.48 0L19.5 15v2.5a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"
      fill="#DBEAFE"
    />
  </svg>
);

export const MusicFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <circle cx="12" cy="12" r="9.5" fill="#F97316" />
    <path
      d="M14.8 7.2v7.2a2.1 2.1 0 1 1-1.4-1.98V9.2l-3.6.9v5.3a2.1 2.1 0 1 1-1.4-1.98V8.55a1 1 0 0 1 .76-.97l4.6-1.15a.85.85 0 0 1 1.04.77z"
      fill="#FFFFFF"
    />
  </svg>
);

export const VideosFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <rect x="3" y="5" width="18" height="14" rx="2.4" fill="#8B5CF6" />
    <rect x="4.6" y="7" width="2.2" height="2" rx="0.5" fill="#EDE9FE" />
    <rect x="4.6" y="11" width="2.2" height="2" rx="0.5" fill="#EDE9FE" />
    <rect x="4.6" y="15" width="2.2" height="2" rx="0.5" fill="#EDE9FE" />
    <rect x="17.2" y="7" width="2.2" height="2" rx="0.5" fill="#EDE9FE" />
    <rect x="17.2" y="11" width="2.2" height="2" rx="0.5" fill="#EDE9FE" />
    <rect x="17.2" y="15" width="2.2" height="2" rx="0.5" fill="#EDE9FE" />
    <path d="M10.2 9.2l5 2.8-5 2.8V9.2z" fill="#FFFFFF" />
  </svg>
);

export const RecycleBinFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <path d="M6.2 6.8h11.6l-1.25 13.2a1.4 1.4 0 0 1-1.4 1.25H8.85a1.4 1.4 0 0 1-1.4-1.25L6.2 6.8z" fill="#E2E8F0" stroke="#94A3B8" strokeWidth="1.2" />
    <path d="M5 6.8h14a.9.9 0 0 0 0-1.8H14.6l-.7-1.1a1 1 0 0 0-.84-.45h-2.12a1 1 0 0 0-.84.45L9.4 5H5a.9.9 0 0 0 0 1.8z" fill="#94A3B8" />
    <path d="M12 10.2l1.8 3h-3.6l1.8-3zm-2.4 4.2h4.8l-.9 1.6h-3l-.9-1.6z" fill="#0284C7" />
  </svg>
);

export const DriveFluentIcon: React.FC<IconProps & { isSystem?: boolean }> = ({
  className = "w-4 h-4",
  isSystem = false,
}) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <rect x="3.5" y="13.5" width="17" height="6.2" rx="1.6" fill="#475569" />
    <path d="M4.2 13.5l2.2-3.4a1.2 1.2 0 0 1 1.01-.55h9.18a1.2 1.2 0 0 1 1.01.55l2.2 3.4H4.2z" fill="#94A3B8" />
    <circle cx="17.5" cy="16.6" r="1.1" fill="#34D399" />
    <rect x="5.8" y="16" width="5.5" height="1.2" rx="0.6" fill="#CBD5E1" />
    {isSystem && (
      <g transform="translate(8, 2.2)">
        <rect x="0" y="0" width="3.6" height="3.6" rx="0.5" fill="#0EA5E9" />
        <rect x="4.4" y="0" width="3.6" height="3.6" rx="0.5" fill="#38BDF8" />
        <rect x="0" y="4.4" width="3.6" height="3.6" rx="0.5" fill="#38BDF8" />
        <rect x="4.4" y="4.4" width="3.6" height="3.6" rx="0.5" fill="#0284C7" />
      </g>
    )}
  </svg>
);

export const DrivesGroupFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <rect x="3" y="11" width="18" height="8" rx="1.8" fill="#475569" />
    <path d="M3.8 11L6.2 7a1.3 1.3 0 0 1 1.12-.64h9.36A1.3 1.3 0 0 1 17.8 7l2.4 4H3.8z" fill="#94A3B8" />
    <rect x="5.5" y="14.3" width="6.5" height="1.4" rx="0.7" fill="#E2E8F0" />
    <circle cx="17.8" cy="15" r="1.2" fill="#22C55E" />
  </svg>
);

export const NetworkFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <circle cx="12" cy="12" r="9" fill="#10B981" />
    <ellipse cx="12" cy="12" rx="4.2" ry="9" stroke="#D1FAE5" strokeWidth="1.3" />
    <path d="M3.5 9.2h17M3.5 14.8h17" stroke="#D1FAE5" strokeWidth="1.3" />
  </svg>
);

export const WslFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <rect x="3" y="3" width="18" height="18" rx="4.5" fill="#2563EB" />
    <path d="M12 5.8c2.6 0 4.2 2 4.2 5.2 0 3.7-1.6 6.7-4.2 6.7s-4.2-3-4.2-6.7c0-3.2 1.6-5.2 4.2-5.2z" fill="#1E293B" />
    <ellipse cx="12" cy="13.5" rx="2.7" ry="4" fill="#FFFFFF" />
    <circle cx="10.7" cy="9.4" r="0.85" fill="#FFFFFF" />
    <circle cx="13.3" cy="9.4" r="0.85" fill="#FFFFFF" />
    <circle cx="10.8" cy="9.4" r="0.4" fill="#0F172A" />
    <circle cx="13.2" cy="9.4" r="0.4" fill="#0F172A" />
    <path d="M10.8 11.1c.8.8 1.6.8 2.4 0-.4.9-.8 1.3-1.2 1.3s-.8-.4-1.2-1.3z" fill="#F59E0B" />
    <ellipse cx="9.6" cy="17.8" rx="1.6" ry="0.9" fill="#F59E0B" />
    <ellipse cx="14.4" cy="17.8" rx="1.6" ry="0.9" fill="#F59E0B" />
  </svg>
);

export const FolderFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <path
      d="M3 6.2A2.2 2.2 0 0 1 5.2 4h4.1c.6 0 1.18.25 1.58.7l1.1 1.25c.22.25.54.4.88.4h5.94A2.2 2.2 0 0 1 21 8.55V17.8A2.2 2.2 0 0 1 18.8 20H5.2A2.2 2.2 0 0 1 3 17.8V6.2z"
      fill="#F59E0B"
    />
    <path
      d="M3 8.8h18v9A2.2 2.2 0 0 1 18.8 20H5.2A2.2 2.2 0 0 1 3 17.8v-9z"
      fill="#FBBF24"
    />
  </svg>
);

export const CustomPinFolderIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <FolderFluentIcon className={className} />
);

export const RecentFluentIcon: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <circle cx="12" cy="12" r="9.2" fill="#0EA5E9" />
    <circle cx="12" cy="12" r="7.2" fill="#E0F2FE" />
    <path
      d="M12 7.5v4.7l3.2 2"
      stroke="#0284C7"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const KnownFolderFluentIcon: React.FC<{
  id: string;
  className?: string;
}> = ({ id, className = "w-4 h-4" }) => {
  switch (id) {
    case "desktop":
      return <DesktopFluentIcon className={className} />;
    case "downloads":
      return <DownloadsFluentIcon className={className} />;
    case "documents":
      return <DocumentsFluentIcon className={className} />;
    case "pictures":
      return <PicturesFluentIcon className={className} />;
    case "music":
      return <MusicFluentIcon className={className} />;
    case "videos":
      return <VideosFluentIcon className={className} />;
    default:
      return <FolderFluentIcon className={className} />;
  }
};
