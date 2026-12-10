import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Resume–JD Fit Analyzer",
  description:
    "Auditable multimodal resume and job description fit analyzer powered by Gemini.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
