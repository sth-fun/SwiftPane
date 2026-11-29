import React, { useId } from "react";

interface AppBrandIconProps {
  className?: string;
}

export const AppBrandIcon: React.FC<AppBrandIconProps> = ({
  className = "w-6 h-6 shrink-0",
}) => {
  const uid = useId();
  const bgId = `${uid}-bg`;
  const tabId = `${uid}-tab`;

  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient
          id={bgId}
          x1="4"
          y1="4"
          x2="60"
          y2="60"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#0F172A" />
          <stop offset="55%" stopColor="#1E3A8A" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
        <linearGradient
          id={tabId}
          x1="14"
          y1="17"
          x2="48"
          y2="30"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#67E8F9" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="56" height="56" rx="14" fill={`url(#${bgId})`} />
      <rect
        x="4.75"
        y="4.75"
        width="54.5"
        height="54.5"
        rx="13.25"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.2"
        strokeWidth="1.5"
      />
      <path
        d="M14 21.5C14 19.015 16.015 17 18.5 17H26.4C27.6 17 28.75 17.55 29.5 18.5L31.4 20.8H45.5C47.985 20.8 50 22.815 50 25.3V42.5C50 44.985 47.985 47 45.5 47H18.5C16.015 47 14 44.985 14 42.5V21.5Z"
        fill={`url(#${tabId})`}
      />
      <rect x="14" y="24" width="36" height="23" rx="4.2" fill="#FFFFFF" fillOpacity="0.97" />
      <rect x="18.5" y="28" width="10.5" height="15" rx="2" fill="#0369A1" fillOpacity="0.92" />
      <rect x="31.5" y="28" width="14" height="6.5" rx="1.8" fill="#0284C7" fillOpacity="0.88" />
      <rect x="31.5" y="36.5" width="14" height="6.5" rx="1.8" fill="#38BDF8" fillOpacity="0.82" />
    </svg>
  );
};
