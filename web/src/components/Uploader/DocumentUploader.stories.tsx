import type { Meta, StoryObj } from '@storybook/react';
import { ThemeProvider } from '@/lib/theme';
import { DocumentUploader } from './DocumentUploader';

const meta: Meta<typeof DocumentUploader> = {
  title: 'Components/Uploader/DocumentUploader',
  component: DocumentUploader,
  args: {
    refKind: 'tenant',
    refId: '507f1f77bcf86cd799439012',
    category: 'aadhaar',
  },
};

export default meta;
type Story = StoryObj<typeof DocumentUploader>;

export const Idle: Story = {};

export const Compressing: Story = {
  args: {
    initialState: {
      status: 'compressing',
      progress: 5,
      fileName: 'IMG_20260328_camera_aadhaar.jpg',
      originalSizeBytes: 7_800_000,
    },
  },
};

export const UploadingProgress: Story = {
  args: {
    initialState: {
      status: 'uploading',
      progress: 74,
      fileName: 'aadhaar_aarav.jpg',
      originalSizeBytes: 4_800_000,
      compressedSizeBytes: 1_200_000,
      wasCompressed: true,
    },
  },
};

export const ErrorFileTooLarge: Story = {
  args: {
    initialState: {
      status: 'error',
      progress: 0,
      fileName: 'scanned_lease_bundle.pdf',
      originalSizeBytes: 8_400_000,
      errorCode: 'file_too_large',
      errorMessage: 'PDF is 8.0 MB — maximum allowed is 5 MB.',
      canRetry: false,
    },
  },
};

export const ErrorFileTypeNotAllowed: Story = {
  args: {
    initialState: {
      status: 'error',
      progress: 0,
      fileName: 'notes.docx',
      errorCode: 'file_type_not_allowed',
      errorMessage: 'Only JPG, PNG, and PDF files are accepted.',
      canRetry: false,
    },
  },
};

export const ErrorNetworkRetry: Story = {
  args: {
    initialState: {
      status: 'error',
      progress: 0,
      fileName: 'upi_receipt_99421.png',
      compressedSizeBytes: 420_000,
      errorCode: 'upload_failed',
      errorMessage: 'Network error while uploading file to storage.',
      canRetry: true,
    },
  },
};

export const Complete: Story = {
  args: {
    initialState: {
      status: 'complete',
      progress: 100,
      fileName: 'aadhaar_aarav.jpg',
      originalSizeBytes: 4_800_000,
      compressedSizeBytes: 1_200_000,
      wasCompressed: true,
      document: {
        id: 'doc_story_1',
        ref: { kind: 'tenant', id: '507f1f77bcf86cd799439012' },
        category: 'aadhaar',
        file_name: 'aadhaar_aarav.jpg',
        content_type: 'image/jpeg',
        size_bytes: 1_200_000,
        uploaded_by: '507f1f77bcf86cd799439011',
        note: 'Front & back merged',
        created_at: '2026-03-01T10:00:00Z',
        updated_at: '2026-03-01T10:00:00Z',
        archived_at: null,
      },
    },
  },
};

export const DarkThemeStates: Story = {
  render: (args) => (
    <ThemeProvider defaultTheme="dark">
      <div className="space-y-4 rounded-xl bg-bg p-4 text-text">
        <DocumentUploader {...args} />
        <DocumentUploader
          {...args}
          initialState={{
            status: 'uploading',
            progress: 74,
            fileName: 'aadhaar_aarav.jpg',
            originalSizeBytes: 4_800_000,
            compressedSizeBytes: 1_200_000,
            wasCompressed: true,
          }}
        />
        <DocumentUploader
          {...args}
          initialState={{
            status: 'error',
            progress: 0,
            fileName: 'upi_receipt_99421.png',
            errorCode: 'upload_failed',
            errorMessage: 'Network error while uploading file to storage.',
            canRetry: true,
          }}
        />
        <DocumentUploader
          {...args}
          initialState={{
            status: 'complete',
            progress: 100,
            fileName: 'aadhaar_aarav.jpg',
            originalSizeBytes: 4_800_000,
            compressedSizeBytes: 1_200_000,
            wasCompressed: true,
          }}
        />
      </div>
    </ThemeProvider>
  ),
};
