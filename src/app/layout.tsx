import type { Metadata } from "next";
import DesktopChrome from "@/components/desktop-chrome";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/lora";
import "@fontsource-variable/noto-sans-kr";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import "katex/dist/katex.min.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Lumen — A little light on your next paper",
  description:
    "A local-first research paper reader with your Codex. Read, translate, and understand papers in one place.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="ko"
      className="m-0 h-full w-full overflow-hidden p-0 wide:[--sidebar-width:268px] wide:[--panel-width:400px] compact-screen:[--sidebar-width:218px] compact-screen:[--panel-width:320px] tablet:[--sidebar-width:190px] tablet:[--panel-width:310px]"
    >
      <body className="m-0 h-full w-full overflow-hidden bg-reader p-0 font-sans text-[13px] text-foreground antialiased">
        <DesktopChrome>{children}</DesktopChrome>
      </body>
    </html>
  );
}
