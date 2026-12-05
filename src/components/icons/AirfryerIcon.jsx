import React from 'react';

// Airfryer: kasse med skuff og håndtak, damp som stiger. Samme prop-grensesnitt som
// Lucide-ikoner (size, strokeWidth, color) så den kan brukes som device.LucideIcon.
const AirfryerIcon = ({ size = 24, strokeWidth = 2, color = 'currentColor', className, style, ...rest }) => (
    <svg
        aria-hidden="true"
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size * 28 / 26}
        viewBox="0 0 26 28"
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        style={{ flexShrink: 0, ...style }}
        {...rest}
    >
        <path d="M8 4c-1-1.2 1-1.8 0-3" /><path d="M13 4c-1-1.2 1-1.8 0-3" /><path d="M18 4c-1-1.2 1-1.8 0-3" />
        <path d="M5 8h16a2 2 0 0 1 2 2v13a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V10a2 2 0 0 1 2-2Z" />
        <path d="M3 15h20" /><path d="M10 20h6" /><circle cx="18.5" cy="11.5" r="1" />
    </svg>
);

export default AirfryerIcon;
