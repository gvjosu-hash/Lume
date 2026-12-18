import { Logo } from './Logo';
import { PrivacyBadge } from './PrivacyBadge';

export function Header() {
  return (
    <header className="sticky top-0 z-20 h-16 shrink-0 border-b border-line bg-canvas/90 backdrop-blur-sm">
      <div className="mx-auto flex h-full max-w-6xl items-center justify-between px-4 sm:px-6">
        <Logo />
        <PrivacyBadge />
      </div>
    </header>
  );
}
