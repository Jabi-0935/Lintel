import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Download, FileText, Info, KeyRound, Loader2, LogOut, Users, Zap } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';
import type { VersionResponse } from '@/api';
import { ListRow } from '@/components/ListRow';
import { useOnlineStatus } from '@/components/OfflineBanner';
import { PageHeader } from '@/components/PageHeader';
import { ResponsiveSheet } from '@/components/ResponsiveSheet';
import { ThemeToggle } from '@/components/ThemeToggle';
import { useToast } from '@/components/Toast';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { apiClient, isApiError } from '@/lib/apiClient';
import { useAuth } from '@/lib/auth';
import { FEATURE_DOCUMENTS } from '@/lib/features';
import { getTodayIstIso } from '@/features/tenancies/schemas';

const profileSchema = z.object({
  name: z.string().trim().min(2, 'Enter at least 2 characters'),
  phone: z.string().trim().optional(),
});

type ProfileValues = z.infer<typeof profileSchema>;

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
    confirmPassword: z.string().min(8, 'Confirm your new password'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

type PasswordValues = z.infer<typeof passwordSchema>;

export function MenuPage() {
  const { user, updateProfile, changePassword, logout } = useAuth();
  const { toast } = useToast();
  const isOnline = useOnlineStatus();
  const navigate = useNavigate();

  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [changePwOpen, setChangePwOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const versionQuery = useQuery({
    queryKey: ['system', 'version'],
    queryFn: () => apiClient.get<VersionResponse>('/version', { skipAuth: true }),
    enabled: aboutOpen,
    staleTime: Infinity,
  });

  const profileForm = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    values: {
      name: user?.name ?? '',
      phone: user?.phone ?? '',
    },
  });

  const passwordForm = useForm<PasswordValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const handleSaveProfile = async (values: ProfileValues) => {
    setProfileError(null);
    try {
      await updateProfile({
        name: values.name,
        phone: values.phone ? values.phone : null,
      });
      toast({ title: 'Profile updated', tone: 'success' });
      setEditProfileOpen(false);
    } catch (err) {
      setProfileError(isApiError(err) ? err.message : 'Unable to update profile.');
    }
  };

  const handleSavePassword = async (values: PasswordValues) => {
    setPwError(null);
    try {
      await changePassword({
        current_password: values.currentPassword,
        new_password: values.newPassword,
      });
      passwordForm.reset();
      toast({ title: 'Password changed', tone: 'success' });
      setChangePwOpen(false);
    } catch (err) {
      setPwError(isApiError(err) ? err.message : 'Unable to change password.');
    }
  };

  const handleSignOut = async () => {
    await logout();
    void navigate('/login', { replace: true });
  };

  const handleExportData = async () => {
    if (isExporting || !isOnline) return;
    setIsExporting(true);
    setExportError(null);
    try {
      const { blob, filename } = await apiClient.getBlob('/me/export');
      const downloadName = filename ?? `house-export-${getTodayIstIso()}.zip`;
      const objectUrl = window.URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = downloadName;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        window.URL.revokeObjectURL(objectUrl);
      }
      toast({
        title: 'Data export ready',
        description: `Downloaded ${downloadName}`,
        tone: 'success',
      });
    } catch (err) {
      const message = isApiError(err) ? err.message : 'Unable to export your data right now.';
      setExportError(message);
      toast({ title: 'Export failed', description: message, tone: 'error' });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <>
      <PageHeader title="Menu" subtitle="Account & workspace" />

      <div className="mx-auto max-w-[760px] space-y-4 px-4 py-4 lg:px-7 lg:py-6">
        {/* Profile Summary */}
        <Card className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={user?.name ?? 'Owner'} size="lg" />
            <div className="min-w-0">
              <p className="text-base font-semibold text-text truncate">{user?.name ?? 'Owner'}</p>
              <p className="text-sm text-text-muted truncate">{user?.email ?? ''}</p>
              {user?.phone && <p className="text-xs text-text-subtle truncate">{user.phone}</p>}
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setEditProfileOpen(true)}
            className="shrink-0"
          >
            Edit
          </Button>
        </Card>

        {/* Workspace Links (visible on mobile too so all 7 modules are reachable) */}
        <Card padding="none" className="overflow-hidden divide-y divide-border">
          <ListRow
            leading={<Users className="h-5 w-5 text-text-muted" aria-hidden="true" />}
            title="Tenants"
            subtitle="Offline tenant records & KYC"
            showChevron
            onClick={() => navigate('/tenants')}
          />
          <ListRow
            leading={<Zap className="h-5 w-5 text-text-muted" aria-hidden="true" />}
            title="Utility Bills"
            subtitle="Electricity, water & municipal"
            showChevron
            onClick={() => navigate('/bills')}
          />
          {FEATURE_DOCUMENTS && (
            <ListRow
              leading={<FileText className="h-5 w-5 text-text-muted" aria-hidden="true" />}
              title="Documents"
              subtitle="Agreements, IDs & receipts"
              showChevron
              onClick={() => navigate('/documents')}
            />
          )}
        </Card>

        {/* Appearance */}
        <Card className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
            Appearance
          </p>
          <ThemeToggle variant="segmented" />
        </Card>

        {/* Security, Data & About */}
        {exportError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-lg border border-danger/30 bg-status-overdue-bg px-3.5 py-2.5 text-xs font-medium text-status-overdue-fg"
          >
            <span>{exportError}</span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!isOnline || isExporting}
              onClick={() => void handleExportData()}
            >
              Retry
            </Button>
          </div>
        )}

        <Card padding="none" className="overflow-hidden divide-y divide-border">
          <ListRow
            leading={
              isExporting ? (
                <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
              ) : (
                <Download className="h-5 w-5 text-text-muted" aria-hidden="true" />
              )
            }
            title="Export my data"
            subtitle={
              !isOnline
                ? 'Available when online · JSON & CSV ZIP archive'
                : isExporting
                  ? 'Preparing your JSON & CSV ZIP archive...'
                  : 'Download all properties, tenants & ledgers (ZIP)'
            }
            showChevron={!isExporting}
            onClick={!isOnline || isExporting ? undefined : () => void handleExportData()}
          />
          <ListRow
            leading={<KeyRound className="h-5 w-5 text-text-muted" aria-hidden="true" />}
            title="Change password"
            showChevron
            onClick={() => setChangePwOpen(true)}
          />
          <ListRow
            leading={<Info className="h-5 w-5 text-text-muted" aria-hidden="true" />}
            title="About House"
            subtitle="Owner-only v1 · Calm property ledger"
            showChevron
            onClick={() => setAboutOpen(true)}
          />
          <ListRow
            leading={<LogOut className="h-5 w-5 text-danger" aria-hidden="true" />}
            title={<span className="font-semibold text-danger">Sign out</span>}
            onClick={handleSignOut}
          />
        </Card>
      </div>

      {/* Edit Profile Sheet */}
      <ResponsiveSheet
        open={editProfileOpen}
        onOpenChange={setEditProfileOpen}
        title="Edit profile"
        description="Update your owner display name and contact phone."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditProfileOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="edit-profile-form"
              loading={profileForm.formState.isSubmitting}
            >
              Save changes
            </Button>
          </div>
        }
      >
        <form
          id="edit-profile-form"
          onSubmit={profileForm.handleSubmit(handleSaveProfile)}
          className="space-y-4"
          noValidate
        >
          {profileError && (
            <div
              role="alert"
              className="rounded-md border border-danger/30 bg-status-overdue-bg px-3 py-2 text-xs font-medium text-status-overdue-fg"
            >
              {profileError}
            </div>
          )}
          <Input
            label="Full name"
            error={profileForm.formState.errors.name?.message}
            {...profileForm.register('name')}
          />
          <Input
            label="Phone"
            type="tel"
            placeholder="+91 98450 12345"
            error={profileForm.formState.errors.phone?.message}
            {...profileForm.register('phone')}
          />
        </form>
      </ResponsiveSheet>

      {/* Change Password Sheet */}
      <ResponsiveSheet
        open={changePwOpen}
        onOpenChange={(open) => {
          setChangePwOpen(open);
          if (!open) {
            setPwError(null);
            passwordForm.reset();
          }
        }}
        title="Change password"
        description="Use at least 8 characters."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setChangePwOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="change-password-form"
              loading={passwordForm.formState.isSubmitting}
            >
              Update password
            </Button>
          </div>
        }
      >
        <form
          id="change-password-form"
          onSubmit={passwordForm.handleSubmit(handleSavePassword)}
          className="space-y-4"
          noValidate
        >
          {pwError && (
            <div
              role="alert"
              className="rounded-md border border-danger/30 bg-status-overdue-bg px-3 py-2 text-xs font-medium text-status-overdue-fg"
            >
              {pwError}
            </div>
          )}
          <Input
            label="Current password"
            type="password"
            autoComplete="current-password"
            error={passwordForm.formState.errors.currentPassword?.message}
            {...passwordForm.register('currentPassword')}
          />
          <Input
            label="New password"
            type="password"
            autoComplete="new-password"
            error={passwordForm.formState.errors.newPassword?.message}
            {...passwordForm.register('newPassword')}
          />
          <Input
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            error={passwordForm.formState.errors.confirmPassword?.message}
            {...passwordForm.register('confirmPassword')}
          />
        </form>
      </ResponsiveSheet>

      {/* About Sheet */}
      <ResponsiveSheet
        open={aboutOpen}
        onOpenChange={setAboutOpen}
        title="About House"
        description="Owner-only residential property & rent ledger."
      >
        <div className="space-y-3 text-sm text-text-muted">
          <div className="flex items-center justify-between rounded-md border border-border bg-surface-muted px-3 py-2">
            <span>Version</span>
            <span className="font-mono text-xs font-semibold text-text">
              {versionQuery.data?.version ?? 'v1.0.0'}
            </span>
          </div>
          <p className="leading-relaxed">
            Built for calm, auditable rent tracking, utility splits, and move-out settlements in
            INR. All monetary totals are computed in exact integer paise.
          </p>
        </div>
      </ResponsiveSheet>
    </>
  );
}
