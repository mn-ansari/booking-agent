import type { Metadata } from "next";
import { productName } from "../components/Brand";
import "./globals.css";
export const metadata: Metadata = {
  title: `${productName} | Booking workspace`,
  description: "Manage appointments, team schedules, and AI-assisted bookings.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
