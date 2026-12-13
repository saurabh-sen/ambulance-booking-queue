import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'RapidDispatch',
  description: 'Ambulance booking and dispatch board for Hyderabad',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
