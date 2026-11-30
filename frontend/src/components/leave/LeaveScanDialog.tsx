import React, { useEffect, useState } from 'react';
import { ExternalLink, FileScan, FolderOpen, Loader2, ScanSearch } from 'lucide-react';
import { apiClient, leaveAPI } from '../../api/client';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import {
  leaveTypeOptionLabel,
  type Employee,
  type LeaveScanEmployeeMatch,
  type LeaveScanFile,
  type LeaveScanReadResponse,
  type LeaveType,
  type LeaveTypeBalances,
} from './leaveTypes';

interface LeaveScanDialogProps {
  open: boolean;
  companyId?: string;
  leaveTypes: LeaveType[];
  onClose: () => void;
  onSaved: (employee: Employee) => void;
}

const LAST_FOLDER_KEY = 'hr-mini-leave-scan-folder';
const labelClass = 'text-xs font-medium text-muted-foreground';

const errorDetail = (err: unknown, fallback: string) => {
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
};

const blobErrorDetail = async (err: unknown, fallback: string) => {
  const data = (err as { response?: { data?: unknown } })?.response?.data;
  if (data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text()) as { detail?: unknown };
      if (typeof parsed.detail === 'string') return parsed.detail;
    } catch {
      return fallback;
    }
  }
  return errorDetail(err, fallback);
};

const LeaveScanDialog: React.FC<LeaveScanDialogProps> = ({
  open,
  companyId,
  leaveTypes,
  onClose,
  onSaved,
}) => {
  const [folderPath, setFolderPath] = useState('');
  const [files, setFiles] = useState<LeaveScanFile[]>([]);
  const [selectedPath, setSelectedPath] = useState('');
  const [listing, setListing] = useState(false);
  const [listed, setListed] = useState(false);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<LeaveScanReadResponse | null>(null);
  const [employeeChoices, setEmployeeChoices] = useState<LeaveScanEmployeeMatch[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [employeeQuery, setEmployeeQuery] = useState('');
  const [leaveTypeId, setLeaveTypeId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [daysInput, setDaysInput] = useState('');
  const [daysTouched, setDaysTouched] = useState(false);
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState('Active');
  const [balances, setBalances] = useState<LeaveTypeBalances | null>(null);
  const [balanceNotice, setBalanceNotice] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewKind, setPreviewKind] = useState<'image' | 'pdf' | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    const query = employeeQuery.trim();
    if (!open || query.length < 2) return;
    const timer = window.setTimeout(async () => {
      try {
        const response = await apiClient.get('/employees/list', {
          params: { q: query, company_id: companyId || undefined },
        });
        const people = (response.data?.data || []) as Employee[];
        setEmployeeChoices((current) => {
          const merged = new Map(current.map((person) => [person.id, person]));
          people.forEach((person) => {
            merged.set(person.id, {
              id: person.id,
              full_name: person.full_name,
              first_name: person.first_name,
              last_name: person.last_name,
              score: 1,
            });
          });
          return Array.from(merged.values());
        });
      } catch {
        // The select still holds the names already read from the form.
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [employeeQuery, companyId, open]);

  useEffect(() => {
    if (!open || !employeeId) {
      setBalances(null);
      return;
    }
    let cancelled = false;
    leaveAPI.balance(employeeId).then((response) => {
      if (!cancelled) {
        setBalances({
          vacation_remaining: response.data.vacation_remaining,
          sick_remaining: response.data.sick_remaining,
        });
      }
    }).catch(() => {
      if (!cancelled) setBalances(null);
    });
    return () => {
      cancelled = true;
    };
  }, [open, employeeId]);

  useEffect(() => {
    if (!open || !selectedPath) {
      setPreviewUrl(null);
      setPreviewKind(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setPreviewLoading(true);
    setPreviewError(null);
    setPreviewUrl(null);
    setPreviewKind(null);
    leaveAPI.previewScan(selectedPath).then((response) => {
      if (cancelled) return;
      const media = String(response.headers['content-type'] || '').split(';')[0].trim();
      objectUrl = URL.createObjectURL(new Blob([response.data], { type: media || 'application/octet-stream' }));
      setPreviewKind(media.includes('pdf') ? 'pdf' : 'image');
      setPreviewUrl(objectUrl);
    }).catch(async (err) => {
      if (cancelled) return;
      setPreviewUrl(null);
      setPreviewKind(null);
      setPreviewError(await blobErrorDetail(err, 'Could not preview the form'));
    }).finally(() => {
      if (!cancelled) setPreviewLoading(false);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, selectedPath]);

  useEffect(() => {
    if (!employeeId || !startDate || !endDate || daysTouched || startDate > endDate) return;
    let cancelled = false;
    leaveAPI.calculateDays(employeeId, startDate, endDate).then((response) => {
      if (!cancelled) setDaysInput(String(response.data.days));
    }).catch(() => {
      // Keep the days already filled in. The person can edit them.
    });
    return () => {
      cancelled = true;
    };
  }, [employeeId, startDate, endDate, daysTouched]);

  const applyFolder = (path: string, nextFiles: LeaveScanFile[]) => {
    setFolderPath(path);
    setFiles(nextFiles);
    setListed(true);
    setDraft(null);
    window.localStorage.setItem(LAST_FOLDER_KEY, path);
    setSelectedPath(nextFiles.length === 1 ? nextFiles[0].path : '');
  };

  const listFolder = async (path?: string, pick = false) => {
    try {
      setListing(true);
      setError(null);
      const response = await leaveAPI.scanFolder(
        pick ? undefined : path,
        pick ? path || folderPath : undefined,
      );
      const data = response.data;
      if (data.cancelled) return;
      applyFolder(data.folder_path || path || '', data.files || []);
    } catch (err) {
      const timedOut = (err as { code?: string })?.code === 'ECONNABORTED';
      setError(
        timedOut
          ? 'The folder picker took too long. Paste the folder path and click Show files.'
          : errorDetail(err, 'Could not read that folder'),
      );
    } finally {
      setListing(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const remembered = window.localStorage.getItem(LAST_FOLDER_KEY) || '';
    setFolderPath(remembered);
    setFiles([]);
    setSelectedPath('');
    setListed(false);
    setDraft(null);
    setError(null);
    setEmployeeQuery('');
    if (remembered) {
      void listFolder(remembered);
    }
  }, [open]);

  const applyDraft = (next: LeaveScanReadResponse) => {
    setDraft(next);
    setEmployeeChoices(next.employee_matches || []);
    setEmployeeId(next.employee_id || '');
    setLeaveTypeId(next.leave_type_id ? String(next.leave_type_id) : '');
    setStartDate(next.start_date || '');
    setEndDate(next.end_date || '');
    setDaysInput(next.days != null ? String(next.days) : '');
    setDaysTouched(false);
    setReason(next.reason || '');
    setStatus('Active');
    setEmployeeQuery('');
    setBalanceNotice(null);
  };

  const readForm = async () => {
    if (!selectedPath) return;
    try {
      setReading(true);
      setError(null);
      const response = await leaveAPI.readScan(selectedPath, companyId);
      applyDraft(response.data);
    } catch (err) {
      setError(errorDetail(err, 'Could not read the form'));
    } finally {
      setReading(false);
    }
  };

  const openForm = async () => {
    const path = draft?.form_path || selectedPath;
    if (!path) return;
    try {
      await leaveAPI.openForm(path);
    } catch (err) {
      setError(errorDetail(err, 'Could not open the form'));
    }
  };

  const save = async () => {
    const days = parseFloat(daysInput);
    const person = employeeChoices.find((item) => item.id === employeeId);
    if (!draft?.form_path) {
      setError('Read a scanned form before saving');
      return;
    }
    if (!person) {
      setError('Choose the employee');
      return;
    }
    if (!leaveTypeId) {
      setError('Choose the leave type');
      return;
    }
    if (!startDate || !endDate || startDate > endDate) {
      setError('Enter a start date and an end date');
      return;
    }
    if (Number.isNaN(days) || days <= 0) {
      setError('Days must be greater than 0 (e.g. 0.5 for a half day)');
      return;
    }
    const leaveType = leaveTypes.find((type) => String(type.id) === leaveTypeId);
    if (!leaveType) {
      setError('Choose a leave type');
      return;
    }

    try {
      setSaving(true);
      setError(null);
      const check = await leaveAPI.validate({
        employee_id: person.id,
        leave_type_code: leaveType.code,
        start_date: startDate,
        end_date: endDate,
        days,
      });
      if (!check.data.valid && (check.data.kind === 'balance' || check.data.kind === 'eligibility')) {
        setBalanceNotice(check.data.reason);
        return;
      }
      if (!check.data.valid) {
        setBalanceNotice(null);
        setError(check.data.reason);
        return;
      }
      setBalanceNotice(null);
      await leaveAPI.create({
        employee_id: person.id,
        leave_type_id: Number(leaveTypeId),
        start_date: startDate,
        end_date: endDate,
        days_requested: days,
        reason,
        status,
        form_path: draft.form_path,
      });
      onSaved({
        id: person.id,
        first_name: person.first_name || '',
        last_name: person.last_name || '',
        full_name: person.full_name,
        status: 'Active',
      });
    } catch (err) {
      setError(errorDetail(err, 'Could not save the leave'));
    } finally {
      setSaving(false);
    }
  };

  const busy = listing || reading || saving;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>Leave from a scanned form</DialogTitle>
          <DialogDescription>
            Choose the folder, pick the application, then check the details before saving.
            The file stays where it is. The leave record stores its path.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-0.5 pr-1">
          {error && (
            <Alert variant="destructive">
              <AlertTitle>Could not continue</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col gap-2">
            <Label htmlFor="scan-folder" className={labelClass}>
              Folder
            </Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="scan-folder"
                value={folderPath}
                placeholder="Folder that contains the scanned form"
                onChange={(event) => setFolderPath(event.target.value)}
                disabled={busy}
              />
              <div className="flex gap-2">
                <Button variant="outline" disabled={busy} onClick={() => listFolder(folderPath, true)}>
                  {listing && !folderPath ? <Loader2 className="animate-spin" /> : <FolderOpen />}
                  Choose folder
                </Button>
                <Button
                  variant="outline"
                  disabled={busy || !folderPath.trim()}
                  onClick={() => listFolder(folderPath.trim())}
                >
                  {listing && folderPath ? <Loader2 className="animate-spin" /> : <ScanSearch />}
                  Show files
                </Button>
              </div>
            </div>
          </div>

          {listing ? (
            <div className="flex flex-col gap-2">
              {Array.from({ length: 4 }).map((_, index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          ) : listed && files.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-lg border border-solid border-border px-6 py-8 text-center">
              <FileScan className="size-8 text-muted-foreground/60" aria-hidden="true" />
              <p className="m-0 text-sm font-medium text-foreground">No scanned forms in this folder</p>
              <p className="m-0 max-w-sm text-sm text-muted-foreground">
                Add a PDF or image of the application, then show the files again.
              </p>
            </div>
          ) : files.length > 0 ? (
            <div className="flex flex-col gap-2">
              <h3 className="m-0 text-sm font-semibold text-foreground">Scanned forms</h3>
              <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                {files.map((file) => {
                  const selected = file.path === selectedPath;
                  return (
                    <button
                      key={file.path}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setSelectedPath(file.path);
                        setDraft(null);
                      }}
                      className={cn(
                        'flex cursor-pointer items-center justify-between gap-3 rounded-md border border-solid px-3 py-2 text-left text-sm transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
                        selected
                          ? 'border-primary bg-primary/5 text-foreground'
                          : 'border-border bg-card text-foreground hover:bg-muted',
                      )}
                    >
                      <span className="truncate">{file.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {Math.max(1, Math.round(file.size / 1024))} KB
                      </span>
                    </button>
                  );
                })}
              </div>
              <div>
                <Button onClick={readForm} disabled={!selectedPath || busy}>
                  {reading ? <Loader2 className="animate-spin" /> : <FileScan />}
                  Read form
                </Button>
              </div>
            </div>
          ) : null}

          {selectedPath && (
            <div className="grid items-start gap-4 border-0 border-solid border-t border-border pt-4 lg:grid-cols-2">
              <div className="flex h-[min(68vh,720px)] flex-col overflow-hidden rounded-lg border border-solid border-border bg-muted/30">
                <p className="m-0 border-0 border-solid border-b border-border px-3 py-2 text-xs font-medium text-muted-foreground">
                  Scanned form
                </p>
                <div className="min-h-0 flex-1 overflow-auto p-2">
                  {previewLoading && <Skeleton className="h-full min-h-80 w-full" />}
                  {!previewLoading && previewError && (
                    <div className="flex h-full min-h-80 flex-col items-center justify-center gap-2 px-4 text-center">
                      <FileScan className="size-8 text-muted-foreground/60" aria-hidden="true" />
                      <p className="m-0 text-sm text-muted-foreground">{previewError}</p>
                    </div>
                  )}
                  {!previewLoading && previewUrl && previewKind === 'image' && (
                    <img src={previewUrl} alt="Scanned leave application" className="h-auto w-full" />
                  )}
                  {!previewLoading && previewUrl && previewKind === 'pdf' && (
                    <iframe
                      title="Scanned leave application"
                      src={previewUrl}
                      className="h-full min-h-[60vh] w-full border-0 bg-background"
                    />
                  )}
                </div>
              </div>

              <div className="flex min-w-0 flex-col gap-4">
          {reading && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {Array.from({ length: 4 }).map((_, index) => (
                <Skeleton key={index} className="h-16 w-full" />
              ))}
            </div>
          )}

          {!draft && !reading && (
            <p className="m-0 text-sm text-muted-foreground">
              The scan is on the left. Read the form, then fill anything it could not recognize.
            </p>
          )}

          {draft && !reading && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="m-0 text-sm font-semibold text-foreground">Review before saving</h3>
                  <p className="m-0 mt-1 truncate text-xs text-muted-foreground" title={draft.form_path}>
                    {draft.form_path}
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={openForm} disabled={busy}>
                  <ExternalLink />
                  Open form
                </Button>
              </div>

              {balanceNotice && (
                <Alert>
                  <AlertTitle>Not enough balance</AlertTitle>
                  <AlertDescription>
                    {balanceNotice} Choose another leave type below, then save.
                  </AlertDescription>
                </Alert>
              )}

              {draft.warnings.length > 0 && (
                <Alert>
                  <AlertTitle>Check these fields</AlertTitle>
                  <AlertDescription>
                    <ul className="m-0 list-disc pl-4">
                      {draft.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <Label htmlFor="scan-employee" className={labelClass}>
                    Employee
                  </Label>
                  <Select value={employeeId || undefined} onValueChange={setEmployeeId}>
                    <SelectTrigger id="scan-employee" className="w-full">
                      <SelectValue placeholder="Select employee" />
                    </SelectTrigger>
                    <SelectContent>
                      {employeeChoices.map((person) => (
                        <SelectItem key={person.id} value={person.id}>
                          {person.full_name} ({person.id})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {draft.employee_name_on_form && (
                    <p className="m-0 text-xs text-muted-foreground">
                      Name on the form: {draft.employee_name_on_form}
                    </p>
                  )}
                  <Input
                    value={employeeQuery}
                    placeholder="Search if the name is missing"
                    aria-label="Search employees"
                    onChange={(event) => setEmployeeQuery(event.target.value)}
                    disabled={busy}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="scan-type" className={labelClass}>
                    Leave Type
                  </Label>
                  <Select
                    value={leaveTypeId || undefined}
                    onValueChange={(value) => {
                      setBalanceNotice(null);
                      setLeaveTypeId(value);
                    }}
                  >
                    <SelectTrigger id="scan-type" className="w-full">
                      <SelectValue placeholder="Select leave type" />
                    </SelectTrigger>
                    <SelectContent>
                      {leaveTypes.map((type) => (
                        <SelectItem key={type.id} value={String(type.id)}>
                          {leaveTypeOptionLabel(type, balances)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {draft.leave_type_on_form && (
                    <p className="m-0 text-xs text-muted-foreground">
                      Type on the form: {draft.leave_type_on_form}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="scan-status" className={labelClass}>
                    Status
                  </Label>
                  <Select value={status} onValueChange={setStatus}>
                    <SelectTrigger id="scan-status" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Active">Active</SelectItem>
                      <SelectItem value="Cancelled">Cancelled</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="scan-start" className={labelClass}>
                    Start Date
                  </Label>
                  <Input
                    id="scan-start"
                    type="date"
                    value={startDate}
                    onChange={(event) => {
                      setDaysTouched(false);
                      setStartDate(event.target.value);
                    }}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="scan-end" className={labelClass}>
                    End Date
                  </Label>
                  <Input
                    id="scan-end"
                    type="date"
                    value={endDate}
                    onChange={(event) => {
                      setDaysTouched(false);
                      setEndDate(event.target.value);
                    }}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="scan-days" className={labelClass}>
                    Days
                  </Label>
                  <Input
                    id="scan-days"
                    inputMode="decimal"
                    className="tabular-nums"
                    value={daysInput}
                    onChange={(event) => {
                      setDaysTouched(true);
                      setDaysInput(event.target.value);
                    }}
                  />
                  <p className="m-0 text-xs text-muted-foreground">
                    Calculated from the dates. Use 0.5 for a half day.
                  </p>
                </div>

                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <Label htmlFor="scan-reason" className={labelClass}>
                    Reason/Note
                  </Label>
                  <Textarea
                    id="scan-reason"
                    rows={3}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </div>
              </div>
            </div>
          )}
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!draft || busy}>
            {saving && <Loader2 className="animate-spin" />}
            Save leave
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LeaveScanDialog;
