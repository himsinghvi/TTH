import { cn } from "./ui";

export function Footer({ dark = false, className }: { dark?: boolean; className?: string }) {
  return (
    <footer className={cn("no-print py-4 text-center text-xs leading-relaxed", dark ? "text-stone-500" : "text-stone-400", className)}>
      <div>© {new Date().getFullYear()} Himanshu Singhvi</div>
      <a href="mailto:himsinghvi@gmail.com" className={cn("hover:underline", dark ? "hover:text-gold-200" : "hover:text-ink")}>
        himsinghvi@gmail.com
      </a>
    </footer>
  );
}
