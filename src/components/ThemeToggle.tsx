import { PixelMoonIcon, PixelSunIcon } from './PixelIcons';
import type { ThemeMode } from '../lib/theme';

interface ThemeToggleProps { theme: ThemeMode; onToggle: () => void; }

export function ThemeToggle({ theme, onToggle }: ThemeToggleProps) {
  const isDark = theme === 'dark';
  return (
    <button type="button" onClick={onToggle}
      aria-label={isDark ? 'สลับโหมดสว่าง' : 'สลับโหมดมืด'}
      className="px-btn px-btn-white min-h-[44px] min-w-[44px] px-2 flex items-center justify-center gap-1 text-xs font-bold">
      {isDark ? <PixelSunIcon size={18} /> : <PixelMoonIcon size={18} />}
      <span className="hidden sm:inline text-[11px]">{isDark ? 'สว่าง' : 'มืด'}</span>
    </button>
  );
}
