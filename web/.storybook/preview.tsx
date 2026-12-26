import type { Decorator, Preview } from '@storybook/react';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '../src/components/Toast';
import { ThemeProvider } from '../src/lib/theme';
import '../src/styles/globals.css';

const withThemeAndRouter: Decorator = (Story, context) => {
  const globals = Reflect.get(context, 'globals') as { theme?: string } | undefined;
  const selectedTheme = globals?.theme === 'dark' ? 'dark' : 'light';
  return (
    <ThemeProvider defaultTheme={selectedTheme}>
      <ToastProvider>
        <MemoryRouter>
          <div className="min-h-[200px] bg-bg p-4 text-text">
            <Story />
          </div>
        </MemoryRouter>
      </ToastProvider>
    </ThemeProvider>
  );
};

const preview: Preview = {
  globalTypes: {
    theme: {
      description: 'Global theme for components',
      toolbar: {
        title: 'Theme',
        icon: 'circlehollow',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    theme: 'light',
  },
  parameters: {
    viewport: {
      viewports: {
        mobile360: {
          name: 'Mobile (360x800)',
          styles: { width: '360px', height: '800px' },
        },
        desktop1440: {
          name: 'Desktop (1440x900)',
          styles: { width: '1440px', height: '900px' },
        },
      },
      defaultViewport: 'mobile360',
    },
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
  },
  decorators: [withThemeAndRouter],
};

export default preview;
