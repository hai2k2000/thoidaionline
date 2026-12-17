import type { Metadata, Viewport } from "next";
import { Be_Vietnam_Pro, Geist_Mono } from "next/font/google";
import { connection } from "next/server";
import "./globals.css";
import { AuthProvider } from "@/lib/auth";
import ActionFeedbackProvider from "@/components/ActionFeedbackProvider";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import PushNotificationCard from "@/components/PushNotificationCard";
import ServiceWorkerRegistration from "@/components/ServiceWorkerRegistration";
import VersionRefresh from "@/components/VersionRefresh";
import NavigationProgress from "@/components/NavigationProgress";
import AiAssistantDock from "@/components/AiAssistantDock";
import { getReleaseBuild, getReleaseLabel } from "@/lib/releaseBuild.mjs";
import { ReleaseVersionProvider } from "@/components/ReleaseVersion";

const vietnamSans = Be_Vietnam_Pro({
  variable: "--font-vietnam-sans",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  appleWebApp: { capable: true, title: "Thời Đại Work", statusBarStyle: "default" },
  title: "Thời Đại Work",
  description: "Hệ thống quản lý công việc nội bộ Báo Thời Đại",
  icons: {
    icon: "/favicon-td.png",
    shortcut: "/favicon-td.png",
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = { themeColor: "#ea580c", viewportFit: "cover" };

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  await connection();

  return (
    <html lang="vi">
      <body
        className={`${vietnamSans.variable} ${geistMono.variable} antialiased`}
      >
        <ServiceWorkerRegistration />
        <NavigationProgress />
        <VersionRefresh build={await getReleaseBuild()} />
        <ReleaseVersionProvider label={await getReleaseLabel()}><ActionFeedbackProvider><ConfirmDialogProvider><AuthProvider><PushNotificationCard banner />{children}<AiAssistantDock /></AuthProvider></ConfirmDialogProvider></ActionFeedbackProvider></ReleaseVersionProvider>
      </body>
    </html>
  );
}
