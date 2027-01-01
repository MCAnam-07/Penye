import React from 'react';

interface PenyeLogoProps {
  size?: number;
}

export const PenyeLogo: React.FC<PenyeLogoProps> = ({ size = 34 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 40 40"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-label="Logo Penye"
  >
    <rect width="40" height="40" rx="10" fill="#162E4D" />
    <rect x="1" y="1" width="38" height="38" rx="9" stroke="#2DD4BF" strokeOpacity="0.35" />
    <path
      d="M20 9.5C18.35 9.5 17 10.85 17 12.5C17 13.75 17.78 14.82 18.88 15.26L20 15.72V17.5L10.5 23.2C9.85 23.58 9.5 24.28 9.5 25.02C9.5 26.18 10.44 27.12 11.6 27.12H28.4C29.56 27.12 30.5 26.18 30.5 25.02C30.5 24.28 30.15 23.58 29.5 23.2L20 17.5"
      stroke="#2DD4BF"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M14.5 27.12V30.5H25.5V27.12"
      stroke="#FFFFFF"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
