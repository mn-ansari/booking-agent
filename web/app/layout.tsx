import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Salon Desk | Reception workspace",
  description: "Salon reception, service menus and appointments.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
