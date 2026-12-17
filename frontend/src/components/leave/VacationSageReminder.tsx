import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Check } from 'lucide-react';
import { leavePayrollAPI } from '../../api/client';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';

export interface VacationPercentReminder {
  employee_id: string;
  employee_name: string;
  company_id: string;
  company_name: string;
  plan_name: string;
  union_member: boolean;
  years_of_service: number;
  stored_percent?: number | null;
  current_percent: number;
  target_percent: number;
  effective_date: string;
  kind: 'upcoming';
  override: boolean;
  detail: string;
}

const formatPercent = (value?: number | null) => {
  if (value == null) return '—';
  const text = String(value);
  return text.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') + '%';
};

interface VacationSageReminderProps {
  companyId?: string | null;
  /** Dashboard shows a count. The leave page shows the people to review. */
  variant?: 'indicator' | 'list';
}

const VacationSageReminder: React.FC<VacationSageReminderProps> = ({
  companyId,
  variant = 'list',
}) => {
  const [rows, setRows] = useState<VacationPercentReminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await leavePayrollAPI.listVacationReminders(companyId || undefined);
      setRows(response.data.data || []);
      setError(null);
      setHidden(false);
    } catch (err: any) {
      if (err.response?.status === 403) {
        setHidden(true);
        return;
      }
      setError(err.response?.data?.detail || 'Could not load vacation plan reminders');
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    load();
  }, [load]);

  const markUpdated = async (row: VacationPercentReminder) => {
    const key = `${row.employee_id}-${row.effective_date}`;
    setSavingId(key);
    try {
      await leavePayrollAPI.ackVacationReminder({
        employee_id: row.employee_id,
        kind: row.kind,
        effective_date: row.effective_date,
        percent: row.target_percent,
      });
      setRows((current) =>
        current.filter(
          (item) =>
            !(item.employee_id === row.employee_id && item.effective_date === row.effective_date)
        )
      );
    } catch (err: any) {
      setError(err.response?.data?.detail || 'Could not save the Sage confirmation');
    } finally {
      setSavingId(null);
    }
  };

  if (hidden) return null;

  if (variant === 'indicator') {
    if (loading || error || rows.length === 0) return null;
    const count = rows.length;
    return (
      <Link
        to="/leaves"
        className="inline-flex w-fit items-center gap-2 rounded-lg border border-solid border-border bg-card px-3 py-2 text-sm text-foreground no-underline transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <Bell className="size-4 text-primary" aria-hidden="true" />
        <span>
          {count} vacation % {count === 1 ? 'change' : 'changes'} coming up
        </span>
        <span className="text-muted-foreground">Review on Leave Dashboard</span>
      </Link>
    );
  }

  return (
    <Card className="gap-0 py-0">
      <CardHeader className="gap-1 px-5 pt-5 pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Bell className="size-4 text-primary" aria-hidden="true" />
          Vacation % coming up
        </CardTitle>
        <CardDescription>
          Staff whose plan percent changes in the next 90 days. Vacation % is the rate on the
          vacation ledger. The override on the employee record keeps a different ledger rate.
          Check Same as Sage after that new percent is set in Sage.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-5 pb-5">
        {error && (
          <Alert variant="destructive" className="mb-3">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {loading ? (
          <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading vacation reminders">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-3/4" />
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-solid border-border px-4 py-8 text-center">
            <Check className="size-8 text-muted-foreground/70" aria-hidden="true" />
            <p className="m-0 text-sm font-medium text-foreground">No vacation % changes coming up</p>
            <p className="m-0 max-w-md text-sm text-muted-foreground">
              Nobody reaches a new Canada law or collective agreement rate in the next 90 days.
            </p>
          </div>
        ) : (
          <div className="overflow-auto rounded-md border border-solid border-border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Staff</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead className="text-right">Vacation %</TableHead>
                  <TableHead className="text-right">New %</TableHead>
                  <TableHead>Changes on</TableHead>
                  <TableHead>Same as Sage</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const key = `${row.employee_id}-${row.effective_date}`;
                  const checkId = `sage-${key}`;
                  return (
                    <TableRow key={key}>
                      <TableCell>
                        <div className="font-medium text-foreground">{row.employee_name}</div>
                        <div className="text-xs text-muted-foreground">
                          {row.employee_id}
                          {companyId ? '' : ` · ${row.company_name}`}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div>{row.plan_name}</div>
                        <div className="text-xs text-muted-foreground">{row.years_of_service} years</div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatPercent(row.current_percent)}
                        {row.override && (
                          <div className="text-xs font-normal text-muted-foreground">Ledger override</div>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatPercent(row.target_percent)}
                      </TableCell>
                      <TableCell className="tabular-nums">{row.effective_date}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id={checkId}
                            checked={false}
                            disabled={savingId === key}
                            onCheckedChange={(checked) => {
                              if (checked === true) markUpdated(row);
                            }}
                          />
                          <Label htmlFor={checkId} className="text-sm font-normal">
                            Same as Sage
                          </Label>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default VacationSageReminder;
