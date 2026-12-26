import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['class', '[data-theme="dark"]'],
  content: ['./index.html', './src/**/*.{ts,tsx}', './.storybook/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--color-semantic-bg)',
        surface: 'var(--color-semantic-surface)',
        'surface-elevated': 'var(--color-semantic-surface-elevated)',
        'surface-muted': 'var(--color-semantic-surface-muted)',
        'surface-subtle': 'var(--color-semantic-surface-muted)',
        border: 'var(--color-semantic-border)',
        'border-strong': 'var(--color-semantic-border-strong)',
        text: 'var(--color-semantic-text)',
        'text-muted': 'var(--color-semantic-text-muted)',
        'text-subtle': 'var(--color-semantic-text-subtle)',
        primary: {
          DEFAULT: 'var(--color-semantic-primary)',
          hover: 'var(--color-semantic-primary-hover)',
          text: 'var(--color-semantic-primary-text)',
          soft: 'var(--color-semantic-primary-soft-bg)',
          'soft-text': 'var(--color-semantic-primary-soft-text)',
        },
        link: 'var(--color-semantic-link)',
        success: 'var(--color-semantic-success)',
        warning: 'var(--color-semantic-warning)',
        danger: {
          DEFAULT: 'var(--color-semantic-danger)',
          bg: 'var(--color-semantic-danger-bg)',
          text: 'var(--color-semantic-danger-text)',
        },
        info: 'var(--color-semantic-info)',
        'focus-ring': 'var(--color-semantic-focus-ring)',
        brand: {
          50: 'var(--color-brand-50)',
          100: 'var(--color-brand-100)',
          200: 'var(--color-brand-200)',
          300: 'var(--color-brand-300)',
          400: 'var(--color-brand-400)',
          500: 'var(--color-brand-500)',
          600: 'var(--color-brand-600)',
          700: 'var(--color-brand-700)',
          800: 'var(--color-brand-800)',
          900: 'var(--color-brand-900)',
          950: 'var(--color-brand-950)',
        },
        status: {
          paid: {
            bg: 'var(--status-paid-bg)',
            fg: 'var(--status-paid-fg)',
          },
          partial: {
            bg: 'var(--status-partial-bg)',
            fg: 'var(--status-partial-fg)',
          },
          due: {
            bg: 'var(--status-due-bg)',
            fg: 'var(--status-due-fg)',
          },
          overdue: {
            bg: 'var(--status-overdue-bg)',
            fg: 'var(--status-overdue-fg)',
          },
          vacant: {
            bg: 'var(--status-vacant-bg)',
            fg: 'var(--status-vacant-fg)',
          },
          occupied: {
            bg: 'var(--status-occupied-bg)',
            fg: 'var(--status-occupied-fg)',
          },
          maintenance: {
            bg: 'var(--status-maintenance-bg)',
            fg: 'var(--status-maintenance-fg)',
          },
        },
      },
      fontFamily: {
        sans: ['var(--font-family-sans)'],
        mono: ['var(--font-family-mono)'],
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        full: 'var(--radius-full)',
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
      },
      zIndex: {
        base: 'var(--z-base)',
        sticky: 'var(--z-sticky)',
        nav: 'var(--z-nav)',
        sheet: 'var(--z-sheet)',
        modal: 'var(--z-modal)',
        toast: 'var(--z-toast)',
      },
      transitionDuration: {
        fast: 'var(--motion-duration-fast)',
        normal: 'var(--motion-duration-normal)',
        slow: 'var(--motion-duration-slow)',
      },
      transitionTimingFunction: {
        standard: 'var(--motion-easing-standard)',
        emphasized: 'var(--motion-easing-emphasized)',
        exit: 'var(--motion-easing-exit)',
      },
    },
  },
  plugins: [],
};

export default config;
