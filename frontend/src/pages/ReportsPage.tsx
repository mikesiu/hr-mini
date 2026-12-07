import React, { useState, useEffect, useCallback } from 'react';
import {
  Download, FileBarChart, FileText, Printer, RefreshCw, ShieldAlert, Users,
} from 'lucide-react';
import { ReportSelector } from '../components/reports/ReportSelector';
import { ReportFilters } from '../components/reports/ReportFilters';
import { ReportPreview } from '../components/reports/ReportPreview';
import { getReportIcon } from '../components/reports/reportCatalog';
import AppToast from '../components/AppToast';
import { reportsAPI } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useCompanyFilter } from '../contexts/CompanyFilterContext';
import {
  ReportType,
  ReportFilters as FilterValues,
} from '../types/reports';
import { FILTER_CONFIGS } from '../utils/filterValidation';
import { downloadVacationLedgerPdfsByEmployee } from '../utils/vacationLedgerPdf';
import { formatLeaveDays, leaveGroupHeading } from '../utils/leaveReportFormat';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
// Dynamic import for ExcelJS

// Helper function to format dates correctly without timezone issues
const formatDateString = (dateString: string | null | undefined): string => {
  if (!dateString) return 'N/A';
  try {
    // Parse YYYY-MM-DD dates locally to avoid timezone issues
    if (dateString.match(/^\d{4}-\d{2}-\d{2}$/)) {
      const [year, month, day] = dateString.split('-').map(Number);
      const date = new Date(year, month - 1, day);
      return date.toLocaleDateString();
    }
    // Fallback for other date formats
    const date = new Date(dateString);
    return date.toLocaleDateString();
  } catch {
    return dateString;
  }
};

export default function ReportsPage() {
  const [reportTypes, setReportTypes] = useState<ReportType[]>([]);
  const [selectedReportType, setSelectedReportType] = useState<string>('');
  const [filters, setFilters] = useState<FilterValues>({});
  const [reportData, setReportData] = useState<any[]>([]);
  const [reportSummary, setReportSummary] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typesLoading, setTypesLoading] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const closeError = useCallback(() => setError(null), []);
  
  const { hasPermission } = useAuth();
  const { companies } = useCompanyFilter();

  // Load available report types
  useEffect(() => {
    const loadReportTypes = async () => {
      try {
        const response = await reportsAPI.getTypes();
        if (response.data.success) {
          setReportTypes(response.data.data);
        }
      } catch (error) {
        console.error('Error loading report types:', error);
        setError('Failed to load report types');
      } finally {
        setTypesLoading(false);
      }
    };

    loadReportTypes();
  }, []);

  // Check permissions after hooks
  if (!hasPermission('report:view')) {
    return (
      <div className="p-6">
        <Alert variant="destructive">
          <ShieldAlert className="size-4" />
          <AlertDescription>
            You don't have permission to access reports. Please contact your administrator.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const handleSelectReport = (reportType: string) => {
    setSelectedReportType(reportType);
    setFiltersOpen(true);
    setReportData([]);
    setReportSummary(null);
    setError(null);
  };

  const handleFiltersChange = (newFilters: FilterValues) => {
    setFilters(newFilters);
  };

  const handleApplyFilters = async () => {
    if (!selectedReportType) return;

    setLoading(true);
    setError(null);

    try {
      // Debug: Log the filters being sent
      console.log('Sending filters:', filters);
      console.log('Sort by:', filters.sort_by);
      console.log('Sort direction:', filters.sort_direction);
      
      let response;
      
      switch (selectedReportType) {
        case 'employee_directory':
          response = await reportsAPI.employeeDirectory(filters);
          break;
        case 'employment_history':
          response = await reportsAPI.employmentHistory(filters);
          break;
        case 'leave_balance':
          response = await reportsAPI.leaveBalance(filters);
          break;
        case 'leave_taken':
          response = await reportsAPI.leaveTaken(filters);
          break;
        case 'vacation_pay_ledger':
          response = await reportsAPI.vacationPayLedger(filters);
          break;
        case 'vacation_accrual':
          response = await reportsAPI.vacationAccrual(filters);
          break;
        case 'salary_analysis':
          response = await reportsAPI.salaryAnalysis(filters);
          break;
        case 'work_permit_status':
          response = await reportsAPI.workPermitStatus(filters);
          break;
        case 'employee_personal_details':
          response = await reportsAPI.employeePersonalDetails(filters);
          break;
        case 'employee_basic_profile':
          response = await reportsAPI.employeeBasicProfile(filters);
          break;
        case 'expense_reimbursement':
          response = await reportsAPI.expenseReimbursement(filters);
          break;
        default:
          throw new Error('Unknown report type');
      }

      if (response.data.success) {
        // Debug: Log the received data
        console.log('Received data:', response.data.data);
        console.log('First 3 records:');
        response.data.data.slice(0, 3).forEach((record: any, index: number) => {
          console.log(`  ${index + 1}. ${record.full_name} (ID: ${record.id})`);
        });
        
        setReportData(response.data.data);
        setReportSummary(response.data.summary);
        setFiltersOpen(false);
      } else {
        setError('Failed to generate report');
      }
    } catch (error: any) {
      console.error('Error generating report:', error);
      setError(error.response?.data?.detail || 'Failed to generate report');
    } finally {
      setLoading(false);
    }
  };

  const handleClearFilters = () => {
    setFilters({});
  };

  const formatPrintFilters = () => {
    const skip = new Set(['sort_by', 'sort_direction', 'group_by', 'group_by_secondary']);
    const source: Record<string, any> = {
      ...(reportSummary?.filters_applied || {}),
      ...filters,
    };
    const parts: string[] = [];
    Object.entries(source).forEach(([key, value]) => {
      if (skip.has(key) || value === undefined || value === null || value === '') return;
      const config = FILTER_CONFIGS.find((f) => f.name === key);
      const label = config?.label
        || (key === 'year' ? 'Year' : key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
      let display = String(value);
      if (key === 'company_id') {
        const company = companies.find((c) => c.id === value);
        display = company
          ? `${company.legal_name}${company.trade_name ? ` (${company.trade_name})` : ''}`
          : display;
      } else if (key === 'employee_ids') {
        const ids = String(value).split(',').map((id) => id.trim()).filter(Boolean);
        display = ids.length <= 1 ? (ids[0] || '') : `${ids.length} selected`;
        if (!display) return;
      } else if (typeof value === 'boolean') {
        display = value ? 'Yes' : 'No';
      }
      parts.push(`<span class="label">${label}:</span> ${display}`);
    });
    if (parts.length === 0) return '';
    return ` &nbsp;·&nbsp; ${parts.join(' &nbsp;·&nbsp; ')}`;
  };

  const handlePrint = () => {
    // Create a print-friendly version
    const printWindow = window.open('', '_blank');
    if (printWindow) {
      const printContent = `
        <!DOCTYPE html>
        <html>
        <head>
          <title>${selectedReportType.replace('_', ' ').toUpperCase()} Report</title>
          <style>
            body { font-family: Arial, sans-serif; margin: 20px; }
            .report-header { text-align: center; margin-bottom: 16px; border-bottom: 2px solid #000; padding-bottom: 10px; }
            .report-title { font-size: 22px; font-weight: bold; margin-bottom: 4px; }
            .report-subtitle { font-size: 12px; color: #666; }
            .report-meta { font-size: 12px; color: #444; margin-bottom: 16px; line-height: 1.5; }
            .report-meta .label { color: #666; }
            table { width: 100%; border-collapse: collapse; margin-top: 12px; }
            th, td { border: 1px solid #000; padding: 8px; text-align: left; font-size: 12px; }
            th { background-color: #f0f0f0; font-weight: bold; }
            .report-footer { margin-top: 24px; text-align: center; font-size: 10px; color: #666; border-top: 1px solid #ccc; padding-top: 8px; }
            @page {
              margin: 15mm;
              @bottom-center {
                content: "Page " counter(page) " of " counter(pages);
                font-size: 10pt;
                color: #666;
              }
            }
          </style>
        </head>
        <body>
          <div class="report-header">
            <div class="report-title">${selectedReportType.replace(/_/g, ' ').toUpperCase()} Report</div>
            <div class="report-subtitle">Generated on ${new Date(reportSummary?.generated_at || Date.now()).toLocaleDateString()}</div>
          </div>
          
          <div class="report-meta">
            <span class="label">Records:</span> ${reportSummary?.total_records || 0}
            ${formatPrintFilters()}
          </div>
          
          ${generatePrintTable()}
          
          <div class="report-footer">
            HR Management System — ${selectedReportType.replace(/_/g, ' ').toUpperCase()} Report
          </div>
        </body>
        </html>
      `;
      
      printWindow.document.write(printContent);
      printWindow.document.close();
      printWindow.print();
      printWindow.close();
    }
  };

  const handlePrintIndividualVacationLedger = async () => {
    if (selectedReportType !== 'vacation_pay_ledger' || !Array.isArray(reportData) || reportData.length === 0) {
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const byEmployee = new Map<
        string,
        { employee_id: string; employee_name: string; rows: any[] }
      >();
      for (const row of reportData as any[]) {
        const key = String(row.employee_id || row.employee_name || '');
        if (!byEmployee.has(key)) {
          byEmployee.set(key, {
            employee_id: row.employee_id || '',
            employee_name: row.employee_name || 'N/A',
            rows: [],
          });
        }
        byEmployee.get(key)!.rows.push(row);
      }

      const companyId = filters.company_id || reportSummary?.filters_applied?.company_id;
      const company = companies.find((c) => c.id === companyId);
      const companyLabel = company
        ? `${company.legal_name}${company.trade_name ? ` (${company.trade_name})` : ''}`
        : companyId || '';
      const year =
        (reportSummary?.filters_applied as any)?.year ||
        (filters.start_date ? String(filters.start_date).slice(0, 4) : '');
      const generated = new Date(reportSummary?.generated_at || Date.now()).toLocaleDateString();

      const result = await downloadVacationLedgerPdfsByEmployee(
        Array.from(byEmployee.values()),
        { companyLabel, year, generated }
      );

      if (result.cancelled) {
        return;
      }
      if (result.fileCount === 0) {
        setError('No employee rows to export');
      }
    } catch (err: any) {
      console.error('Error downloading vacation ledger PDFs:', err);
      setError(err?.message || 'Failed to download employee PDFs');
    } finally {
      setLoading(false);
    }
  };

  const generateGroupedPrintTable = () => {
    if (reportData.length === 0) return '<p>No data available</p>';
    
    let html = '';
    
    // Get table headers based on report type
    const getHeaders = () => {
      switch (selectedReportType) {
        case 'employee_directory':
          return ['Employee ID', 'Name', 'Email', 'Phone', 'Status', 'Position', 'Department', 'Company', 'Hire Date'];
        case 'employment_history':
          return ['Employee', 'Company', 'Position', 'Department', 'Start Date', 'End Date', 'Status', 'Duration'];
        case 'salary_analysis':
          return ['Employee', 'Position', 'Company', 'Pay Rate', 'Pay Type', 'Effective Date', 'End Date', 'Notes'];
        case 'leave_balance':
          return ['Employee', 'Vacation Entitlement', 'Vacation Taken', 'Vacation Balance', 'Sick Entitlement', 'Sick Taken', 'Sick Balance'];
        case 'leave_taken':
          return ['Employee', 'Leave Type', 'Start Date', 'End Date', 'Days', 'Status', 'Reason'];
        case 'vacation_pay_ledger':
          return ['Employee', 'Gross', 'Benefits', 'Vac Paid', 'Vac %', 'Vac Earned', 'Vac Balance $', 'Vac Taken', 'Vac Bal Days', 'Sick Taken', 'Sick Bal'];
        case 'expense_reimbursement':
          return ['Employee', 'Claim ID', 'Paid Date', 'Expense Type', 'Receipts Amount', 'Claims Amount', 'Notes', 'Document'];
        case 'employee_basic_profile':
          return ['Name', 'Company', 'Current Position', 'Age'];
        default:
          return ['Data'];
      }
    };
    
    const headers = getHeaders();
    
    // Process each group
    reportData.forEach((group, groupIndex) => {
      // Group header
      html += `
        <div style="margin-top: 20px; margin-bottom: 10px;">
          <h3 style="background-color: #f0f0f0; padding: 10px; margin: 0; border-left: 4px solid #1976d2;">
            ${selectedReportType === 'leave_taken' ? leaveGroupHeading(group) : `${group.group_value} (${group.group_count} records)`}
          </h3>
        </div>
      `;
      
      // Group table. Skipped when rows live in subgroups (for example employee, then leave category).
      if (group.records && group.records.length > 0) {
      html += '<table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">';
      html += '<thead><tr>';
      headers.forEach(header => {
        html += `<th style="border: 1px solid #000; padding: 8px; background-color: #f0f0f0; font-weight: bold;">${header}</th>`;
      });
      html += '</tr></thead><tbody>';
        group.records.forEach((record: any) => {
          html += '<tr>';
          
          switch (selectedReportType) {
            case 'employee_directory':
              html += `
                <td style="border: 1px solid #000; padding: 8px;">${record.id || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.full_name || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.email || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.phone || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.status || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.position || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.department || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.company_name || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${formatDateString(record.hire_date)}</td>
              `;
              break;
            case 'employment_history':
              html += `
                <td style="border: 1px solid #000; padding: 8px;">
                  ${record.employee_name || 'N/A'}<br>
                  <small>${record.employee_id || 'N/A'}</small>
                </td>
                <td style="border: 1px solid #000; padding: 8px;">${record.company_name || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.position || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.department || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${formatDateString(record.start_date)}</td>
                <td style="border: 1px solid #000; padding: 8px;">${formatDateString(record.end_date)}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.is_active ? 'Active' : 'Inactive'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.duration_days ? record.duration_days + ' days' : 'N/A'}</td>
              `;
              break;
            case 'salary_analysis':
              html += `
                <td style="border: 1px solid #000; padding: 8px;">
                  ${record.employee_name || 'N/A'}<br>
                  <small>${record.employee_id || 'N/A'}</small>
                </td>
                <td style="border: 1px solid #000; padding: 8px;">${record.position || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.company_name || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.pay_rate ? new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(record.pay_rate) : 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.pay_type || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${formatDateString(record.effective_date)}</td>
                <td style="border: 1px solid #000; padding: 8px;">${formatDateString(record.end_date)}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.notes || 'N/A'}</td>
              `;
              break;
            case 'leave_balance':
              html += `
                <td style="border: 1px solid #000; padding: 8px;">
                  <strong>${record.employee_name || 'N/A'}</strong><br>
                  <small>${record.employee_id || 'N/A'}</small>
                </td>
                <td style="border: 1px solid #000; padding: 8px;">${record.vacation_entitlement?.toFixed(1) || '0.0'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.vacation_taken?.toFixed(1) || '0.0'}</td>
                <td style="border: 1px solid #000; padding: 8px;"><strong>${record.vacation_balance?.toFixed(1) || '0.0'}</strong></td>
                <td style="border: 1px solid #000; padding: 8px;">${record.sick_entitlement?.toFixed(1) || '0.0'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.sick_taken?.toFixed(1) || '0.0'}</td>
                <td style="border: 1px solid #000; padding: 8px;"><strong>${record.sick_balance?.toFixed(1) || '0.0'}</strong></td>
              `;
              break;
            case 'leave_taken':
              html += `
                <td style="border: 1px solid #000; padding: 8px;">
                  <strong>${record.employee_name || 'N/A'}</strong><br>
                  <small>${record.employee_id || 'N/A'}</small>
                </td>
                <td style="border: 1px solid #000; padding: 8px;">${record.leave_type_name} (${record.leave_type_code})</td>
                <td style="border: 1px solid #000; padding: 8px;">${formatDateString(record.start_date)}</td>
                <td style="border: 1px solid #000; padding: 8px;">${formatDateString(record.end_date)}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.days_taken || 0}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.status || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.reason || 'N/A'}</td>
              `;
              break;
            case 'expense_reimbursement':
              html += `
                <td style="border: 1px solid #000; padding: 8px;">
                  <strong>${record.employee_name || 'N/A'}</strong><br>
                  <small>${record.employee_id || 'N/A'}</small>
                </td>
                <td style="border: 1px solid #000; padding: 8px;">${record.claim_id || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${formatDateString(record.paid_date)}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.expense_type || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.receipts_amount ? new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(record.receipts_amount) : 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.claims_amount ? new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(record.claims_amount) : 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.notes || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.document_filename || 'N/A'}</td>
              `;
              break;
            case 'employee_basic_profile':
              html += `
                <td style="border: 1px solid #000; padding: 8px;">${record.name || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.company_name || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.current_position || 'N/A'}</td>
                <td style="border: 1px solid #000; padding: 8px;">${record.age ?? 'N/A'}</td>
              `;
              break;
            default:
              html += `<td style="border: 1px solid #000; padding: 8px;">${JSON.stringify(record)}</td>`;
          }
          
          html += '</tr>';
        });
        if (selectedReportType === 'leave_taken' && group.group_summary?.total_days != null) {
          html += `<tr style="background-color: #f5f5f5; font-weight: bold;">
            <td colspan="4" style="border: 1px solid #000; padding: 8px; text-align: right;">Subtotal</td>
            <td style="border: 1px solid #000; padding: 8px;">${formatLeaveDays(group.group_summary.total_days)}</td>
            <td colspan="2" style="border: 1px solid #000; padding: 8px;"></td>
          </tr>`;
        }
      html += '</tbody></table>';
      }
      
      // Handle subgroups if they exist
      if (group.subgroups && group.subgroups.length > 0) {
        group.subgroups.forEach((subgroup: any) => {
          html += `
            <div style="margin-left: 20px; margin-top: 10px;">
              <h4 style="background-color: #f5f5f5; padding: 8px; margin: 0; border-left: 2px solid #666;">
                ${selectedReportType === 'leave_taken' ? leaveGroupHeading(subgroup) : `${subgroup.group_value} (${subgroup.group_count} records)`}
              </h4>
            </div>
          `;
          
          html += '<table style="width: 100%; border-collapse: collapse; margin-bottom: 15px; margin-left: 20px;">';
          html += '<thead><tr>';
          headers.forEach(header => {
            html += `<th style="border: 1px solid #000; padding: 6px; background-color: #f5f5f5; font-weight: bold; font-size: 12px;">${header}</th>`;
          });
          html += '</tr></thead><tbody>';
          
          if (subgroup.records && subgroup.records.length > 0) {
            subgroup.records.forEach((record: any) => {
              html += '<tr>';
              // Use the same record rendering logic as above
              switch (selectedReportType) {
                case 'employment_history':
                  html += `
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">
                      ${record.employee_name || 'N/A'}<br>
                      <small>${record.employee_id || 'N/A'}</small>
                    </td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.company_name || 'N/A'}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.position || 'N/A'}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.department || 'N/A'}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${formatDateString(record.start_date)}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${formatDateString(record.end_date)}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.is_active ? 'Active' : 'Inactive'}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.duration_days ? record.duration_days + ' days' : 'N/A'}</td>
                  `;
                  break;
                case 'leave_balance':
                  html += `
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">
                      <strong>${record.employee_name || 'N/A'}</strong><br>
                      <small>${record.employee_id || 'N/A'}</small>
                    </td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.vacation_entitlement?.toFixed(1) || '0.0'}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.vacation_taken?.toFixed(1) || '0.0'}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;"><strong>${record.vacation_balance?.toFixed(1) || '0.0'}</strong></td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.sick_entitlement?.toFixed(1) || '0.0'}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.sick_taken?.toFixed(1) || '0.0'}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;"><strong>${record.sick_balance?.toFixed(1) || '0.0'}</strong></td>
                  `;
                  break;
                case 'leave_taken':
                  html += `
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">
                      <strong>${record.employee_name || 'N/A'}</strong><br>
                      <small>${record.employee_id || 'N/A'}</small>
                    </td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.leave_type_name} (${record.leave_type_code})</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${formatDateString(record.start_date)}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${formatDateString(record.end_date)}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.days_taken || 0}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.status || 'N/A'}</td>
                    <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${record.reason || 'N/A'}</td>
                  `;
                  break;
                default:
                  html += `<td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${JSON.stringify(record)}</td>`;
              }
              html += '</tr>';
            });
            if (selectedReportType === 'leave_taken' && subgroup.group_summary?.total_days != null) {
              html += `<tr style="background-color: #f5f5f5; font-weight: bold;">
                <td colspan="4" style="border: 1px solid #000; padding: 6px; text-align: right; font-size: 12px;">Subtotal</td>
                <td style="border: 1px solid #000; padding: 6px; font-size: 12px;">${formatLeaveDays(subgroup.group_summary.total_days)}</td>
                <td colspan="2" style="border: 1px solid #000; padding: 6px;"></td>
              </tr>`;
            }
          }
          
          html += '</tbody></table>';
        });
      }
    });
    
    return html;
  };

  const generatePrintTable = () => {
    if (reportData.length === 0) return '<p>No data available</p>';
    
    let tableHtml = '<table>';
    
    // Check if data is grouped
    const isGrouped = reportSummary?.group_by_applied && reportSummary.group_by_applied.length > 0;
    
    if (isGrouped) {
      // Handle grouped data
      return generateGroupedPrintTable();
    }
    
    switch (selectedReportType) {
      case 'employee_directory':
        tableHtml += `
          <thead>
            <tr>
              <th>Employee ID</th>
              <th>Name</th>
              <th>Email</th>
              <th>Phone</th>
              <th>Status</th>
              <th>Position</th>
              <th>Department</th>
              <th>Company</th>
              <th>Hire Date</th>
            </tr>
          </thead>
          <tbody>
        `;
        reportData.forEach(employee => {
          tableHtml += `
            <tr>
              <td>${employee.id || 'N/A'}</td>
              <td>${employee.full_name || 'N/A'}</td>
              <td>${employee.email || 'N/A'}</td>
              <td>${employee.phone || 'N/A'}</td>
              <td>${employee.status || 'N/A'}</td>
              <td>${employee.position || 'N/A'}</td>
              <td>${employee.department || 'N/A'}</td>
              <td>${employee.company_name || 'N/A'}</td>
              <td>${formatDateString(employee.hire_date)}</td>
            </tr>
          `;
        });
        break;
        
      case 'employment_history':
        tableHtml += `
          <thead>
            <tr>
              <th>Employee</th>
              <th>Company</th>
              <th>Position</th>
              <th>Department</th>
              <th>Start Date</th>
              <th>End Date</th>
              <th>Status</th>
              <th>Duration</th>
            </tr>
          </thead>
          <tbody>
        `;
        reportData.forEach(employment => {
          tableHtml += `
            <tr>
              <td>${employment.employee_name}<br><small>${employment.employee_id}</small></td>
              <td>${employment.company_name}</td>
              <td>${employment.position}</td>
              <td>${employment.department || 'N/A'}</td>
              <td>${formatDateString(employment.start_date)}</td>
              <td>${formatDateString(employment.end_date)}</td>
              <td>${employment.is_active ? 'Active' : 'Inactive'}</td>
              <td>${employment.duration_days ? employment.duration_days + ' days' : 'N/A'}</td>
            </tr>
          `;
        });
        break;
        
      case 'salary_analysis':
        tableHtml += `
          <thead>
            <tr>
              <th>Employee</th>
              <th>Position</th>
              <th>Company</th>
              <th>Pay Rate</th>
              <th>Pay Type</th>
              <th>Effective Date</th>
              <th>End Date</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
        `;
        reportData.forEach(salary => {
          tableHtml += `
            <tr>
              <td>${salary.employee_name}<br><small>${salary.employee_id}</small></td>
              <td>${salary.position || 'N/A'}</td>
              <td>${salary.company_name || 'N/A'}</td>
              <td>${new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(salary.pay_rate)}</td>
              <td>${salary.pay_type}</td>
              <td>${formatDateString(salary.effective_date)}</td>
              <td>${formatDateString(salary.end_date)}</td>
              <td>${salary.notes || 'N/A'}</td>
            </tr>
          `;
        });
        break;
        
      case 'leave_balance':
        tableHtml += `
          <thead>
            <tr>
              <th>Employee</th>
              <th>Vacation Entitlement</th>
              <th>Vacation Taken</th>
              <th>Vacation Balance</th>
              <th>Sick Entitlement</th>
              <th>Sick Taken</th>
              <th>Sick Balance</th>
            </tr>
          </thead>
          <tbody>
        `;
        reportData.forEach(balance => {
          tableHtml += `
            <tr>
              <td>
                <strong>${balance.employee_name || 'N/A'}</strong><br>
                <small>${balance.employee_id || 'N/A'}</small>
              </td>
              <td>${balance.vacation_entitlement?.toFixed(1) || '0.0'}</td>
              <td>${balance.vacation_taken?.toFixed(1) || '0.0'}</td>
              <td><strong>${balance.vacation_balance?.toFixed(1) || '0.0'}</strong></td>
              <td>${balance.sick_entitlement?.toFixed(1) || '0.0'}</td>
              <td>${balance.sick_taken?.toFixed(1) || '0.0'}</td>
              <td><strong>${balance.sick_balance?.toFixed(1) || '0.0'}</strong></td>
            </tr>
          `;
        });
        break;
        
      case 'vacation_accrual': {
        const fmt = (n: number) =>
          new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(n || 0);
        tableHtml += `
          <thead>
            <tr>
              <th>Employee</th>
              <th>Vac %</th>
              <th>Opening $</th>
              <th>YTD Gross</th>
              <th>YTD Benefits</th>
              <th>Vac Earned</th>
              <th>Vac Paid</th>
              <th>Accrued Vacation $</th>
              <th>Days Taken</th>
              <th>Days Balance</th>
              <th>Last Pay Date</th>
            </tr>
          </thead>
          <tbody>
        `;
        reportData.forEach((row: any) => {
          tableHtml += `
            <tr>
              <td><strong>${row.employee_name || 'N/A'}</strong><br><small>${row.employee_id || ''}</small></td>
              <td>${row.vacation_percent != null ? row.vacation_percent + '%' : ''}</td>
              <td>${fmt(row.opening_balance)}</td>
              <td>${fmt(row.ytd_gross)}</td>
              <td>${fmt(row.ytd_benefits)}</td>
              <td>${fmt(row.vacation_earned)}</td>
              <td>${fmt(row.vacation_paid)}</td>
              <td><strong>${fmt(row.accrued_vacation)}</strong></td>
              <td>${row.vacation_taken_days ?? 0}</td>
              <td>${row.vacation_balance_days ?? 0}</td>
              <td>${formatDateString(row.last_pay_date)}</td>
            </tr>
          `;
        });
        const total = (key: string) =>
          reportData.reduce((sum: number, r: any) => sum + Number(r[key] || 0), 0);
        tableHtml += `
          <tr style="font-weight:bold;background:#f0f0f0">
            <td>Total (${reportData.length})</td>
            <td></td>
            <td>${fmt(total('opening_balance'))}</td>
            <td>${fmt(total('ytd_gross'))}</td>
            <td>${fmt(total('ytd_benefits'))}</td>
            <td>${fmt(total('vacation_earned'))}</td>
            <td>${fmt(total('vacation_paid'))}</td>
            <td>${fmt(total('accrued_vacation'))}</td>
            <td></td><td></td><td></td>
          </tr>
        `;
        break;
      }

      case 'vacation_pay_ledger':
        tableHtml += `
          <thead>
            <tr>
              <th>Employee</th>
              <th>Payroll Date</th>
              <th>Gross Pay</th>
              <th>Benefits</th>
              <th>Vacation Paid</th>
              <th>Vac %</th>
              <th>Vac Earned</th>
              <th>Vac Balance $</th>
              <th>Vac Taken</th>
              <th>Vac Dates</th>
              <th>Vac Balance Days</th>
              <th>Sick Taken</th>
              <th>Sick Dates</th>
              <th>Sick Bal</th>
            </tr>
          </thead>
          <tbody>
        `;
        reportData.forEach((row: any) => {
          const money = (n: number) =>
            new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(n || 0);
          tableHtml += `
            <tr>
              <td><strong>${row.employee_name || 'N/A'}</strong><br><small>${row.employee_id || ''}</small></td>
              <td><strong>${formatDateString(row.pay_date)}</strong></td>
              <td>${money(row.gross_pay)}</td>
              <td>${money(row.benefits)}</td>
              <td>${money(row.vacation_paid)}</td>
              <td>${row.vacation_percent != null ? row.vacation_percent + '%' : ''}</td>
              <td>${money(row.vacation_amount_earned)}</td>
              <td><strong>${money(row.vacation_balance)}</strong></td>
              <td>${row.vacation_taken_days?.toFixed?.(1) || 0}</td>
              <td>${row.vacation_taken_dates || ''}</td>
              <td>${row.vacation_balance_days?.toFixed?.(1) ?? 0}</td>
              <td>${row.sick_leave_taken_days?.toFixed?.(1) || 0}</td>
              <td>${row.sick_leave_taken_dates || ''}</td>
              <td>${row.sick_leave_balance?.toFixed?.(1) || 0}</td>
            </tr>
          `;
        });
        break;

      case 'leave_taken':
        tableHtml += `
          <thead>
            <tr>
              <th>Employee</th>
              <th>Leave Type</th>
              <th>Start Date</th>
              <th>End Date</th>
              <th>Days</th>
              <th>Status</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
        `;
        reportData.forEach(leave => {
          tableHtml += `
            <tr>
              <td>
                <strong>${leave.employee_name || 'N/A'}</strong><br>
                <small>${leave.employee_id || 'N/A'}</small>
              </td>
              <td>${leave.leave_type_name} (${leave.leave_type_code})</td>
              <td>${formatDateString(leave.start_date)}</td>
              <td>${formatDateString(leave.end_date)}</td>
              <td>${leave.days_taken || 0}</td>
              <td>${leave.status || 'N/A'}</td>
              <td>${leave.reason || 'N/A'}</td>
            </tr>
          `;
        });
        break;
        
      case 'expense_reimbursement':
        tableHtml += `
          <thead>
            <tr>
              <th>Employee</th>
              <th>Claim ID</th>
              <th>Paid Date</th>
              <th>Expense Type</th>
              <th>Receipts Amount</th>
              <th>Claims Amount</th>
              <th>Notes</th>
              <th>Document</th>
            </tr>
          </thead>
          <tbody>
        `;
        reportData.forEach(expense => {
          tableHtml += `
            <tr>
              <td>${expense.employee_name}<br><small>${expense.employee_id}</small></td>
              <td>${expense.claim_id || 'N/A'}</td>
              <td>${formatDateString(expense.paid_date)}</td>
              <td>${expense.expense_type || 'N/A'}</td>
              <td>${expense.receipts_amount ? new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(expense.receipts_amount) : 'N/A'}</td>
              <td>${expense.claims_amount ? new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(expense.claims_amount) : 'N/A'}</td>
              <td>${expense.notes || 'N/A'}</td>
              <td>${expense.document_filename || 'N/A'}</td>
            </tr>
          `;
        });
        break;

      case 'employee_basic_profile':
        tableHtml += `
          <thead>
            <tr>
              <th>Name</th>
              <th>Company</th>
              <th>Current Position</th>
              <th>Age</th>
            </tr>
          </thead>
          <tbody>
        `;
        reportData.forEach(profile => {
          tableHtml += `
            <tr>
              <td>${profile.name || 'N/A'}</td>
              <td>${profile.company_name || 'N/A'}</td>
              <td>${profile.current_position || 'N/A'}</td>
              <td>${profile.age ?? 'N/A'}</td>
            </tr>
          `;
        });
        break;
        
      default:
        tableHtml += '<tbody><tr><td colspan="8">Print view not implemented for this report type</td></tr>';
    }
    
    tableHtml += '</tbody></table>';
    return tableHtml;
  };

  const handleExport = async (format: string) => {
    if (!selectedReportType) return;

    try {
      const { downloadGeneratedExcel } = await import('../utils/downloadFile');
      const filename = `${selectedReportType}_report_${new Date().toISOString().split('T')[0]}.xlsx`;

      const result = await downloadGeneratedExcel({
        filename,
        build: async () => {
          const ExcelJS = await import('exceljs');
          const workbook = new ExcelJS.Workbook();
          const worksheet = workbook.addWorksheet('Report Data');

          const isGrouped = reportSummary?.group_by_applied && reportSummary.group_by_applied.length > 0;
          let currentRow = 1;

          const appendLeaveSubtotalRow = (sheet: any, rowNumber: number, headers: string[], group: any) => {
            if (selectedReportType !== 'leave_taken' || group?.group_summary?.total_days == null) {
              return rowNumber;
            }
            const daysIndex = headers.indexOf('Days');
            headers.forEach((_, index) => {
              const cell = sheet.getCell(rowNumber, index + 1);
              cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'FFF5F5F5' },
              };
              cell.font = { bold: true };
            });
            sheet.getCell(rowNumber, 1).value = 'Subtotal';
            if (daysIndex >= 0) {
              sheet.getCell(rowNumber, daysIndex + 1).value = Number(formatLeaveDays(group.group_summary.total_days));
            }
            return rowNumber + 1;
          };

          if (isGrouped) {
            reportData.forEach((group: any) => {
              worksheet.getCell(`A${currentRow}`).value = selectedReportType === 'leave_taken'
                ? leaveGroupHeading(group)
                : `${group.group_value} (${group.group_count} records)`;
              worksheet.getCell(`A${currentRow}`).font = { bold: true };
              currentRow++;

              const headers = getTableHeaders();

              if (group.records && group.records.length > 0) {
                headers.forEach((header, index) => {
                  const cell = worksheet.getCell(currentRow, index + 1);
                  cell.value = header;
                  cell.font = { bold: true };
                  cell.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: 'FFE0E0E0' },
                  };
                });
                currentRow++;

                group.records.forEach((record: any) => {
                  const row = getTableCells(record);
                  row.forEach((cellValue, index) => {
                    worksheet.getCell(currentRow, index + 1).value = cellValue;
                  });
                  currentRow++;
                });
                currentRow = appendLeaveSubtotalRow(worksheet, currentRow, headers, group);
              }

              if (group.subgroups && group.subgroups.length > 0) {
                group.subgroups.forEach((subgroup: any) => {
                  worksheet.getCell(`A${currentRow}`).value = selectedReportType === 'leave_taken'
                    ? `  ${leaveGroupHeading(subgroup)}`
                    : `  ${subgroup.group_value} (${subgroup.group_count} records)`;
                  worksheet.getCell(`A${currentRow}`).font = { bold: true, italic: true };
                  currentRow++;

                  if (subgroup.records && subgroup.records.length > 0) {
                    if (selectedReportType === 'leave_taken') {
                      headers.forEach((header, index) => {
                        const cell = worksheet.getCell(currentRow, index + 1);
                        cell.value = header;
                        cell.font = { bold: true };
                        cell.fill = {
                          type: 'pattern',
                          pattern: 'solid',
                          fgColor: { argb: 'FFE0E0E0' },
                        };
                      });
                      currentRow++;
                    }
                    subgroup.records.forEach((record: any) => {
                      const row = getTableCells(record);
                      row.forEach((cellValue, index) => {
                        worksheet.getCell(currentRow, index + 1).value = cellValue;
                      });
                      currentRow++;
                    });
                    currentRow = appendLeaveSubtotalRow(worksheet, currentRow, headers, subgroup);
                  }
                });
              }

              currentRow++;
            });
          } else {
            const headers = getTableHeaders();
            headers.forEach((header, index) => {
              const cell = worksheet.getCell(currentRow, index + 1);
              cell.value = header;
              cell.font = { bold: true };
              cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'FFE0E0E0' },
              };
            });
            currentRow++;

            const firstDataRow = currentRow;
            reportData.forEach((record: any) => {
              const row = getTableCells(record);
              row.forEach((cellValue, index) => {
                worksheet.getCell(currentRow, index + 1).value = cellValue;
              });
              currentRow++;
            });

            if (selectedReportType === 'vacation_accrual' && reportData.length > 0) {
              const lastDataRow = currentRow - 1;
              const moneyFmt = '"$"#,##0.00';
              // Cols: 2 = Vac %, 3-8 = money, 9-10 = days
              for (let r = firstDataRow; r <= lastDataRow; r++) {
                worksheet.getCell(r, 2).numFmt = '0.0%';
                for (let c = 3; c <= 8; c++) worksheet.getCell(r, c).numFmt = moneyFmt;
              }
              // Totals row with live SUM formulas
              const totalRow = currentRow;
              worksheet.getCell(totalRow, 1).value = `Total (${reportData.length})`;
              for (let c = 3; c <= 8; c++) {
                const col = worksheet.getColumn(c).letter;
                const cell = worksheet.getCell(totalRow, c);
                cell.value = { formula: `SUM(${col}${firstDataRow}:${col}${lastDataRow})` };
                cell.numFmt = moneyFmt;
              }
              for (let c = 1; c <= headers.length; c++) {
                const cell = worksheet.getCell(totalRow, c);
                cell.font = { bold: true };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F5F5' } };
              }
              currentRow++;
            }
          }

          worksheet.columns.forEach((column) => {
            column.width = 15;
          });

          return workbook.xlsx.writeBuffer();
        },
      });

      if (result === 'cancelled') {
        return;
      }
    } catch (error) {
      console.error('Error exporting report:', error);
      setError('Failed to export report');
    }
  };

  // Helper functions for Excel export
  const getTableHeaders = () => {
    switch (selectedReportType) {
      case 'employee_directory':
        return ['Employee ID', 'Name', 'Email', 'Phone', 'Status', 'Position', 'Department', 'Company', 'Hire Date'];
      case 'employment_history':
        return ['Employee', 'Company', 'Position', 'Department', 'Start Date', 'End Date', 'Status', 'Duration'];
      case 'leave_balance':
        return ['Employee', 'Vacation Entitlement', 'Vacation Taken', 'Vacation Balance', 'Sick Entitlement', 'Sick Taken', 'Sick Balance'];
      case 'leave_taken':
        return ['Employee', 'Leave Type', 'Start Date', 'End Date', 'Days', 'Status', 'Reason'];
      case 'vacation_pay_ledger':
        return [
          'Employee', 'Payroll Date', 'Gross Pay', 'Benefits', 'Vacation Paid',
          'Vacation %', 'Vacation Earned', 'Vacation Balance $', 'Vacation Taken Days',
          'Vacation Taken Dates', 'Vacation Balance Days', 'Sick Taken Days',
          'Sick Taken Dates', 'Sick Balance', 'Opening $',
        ];
      case 'vacation_accrual':
        return [
          'Employee', 'Vacation %', 'Opening $', 'YTD Gross', 'YTD Benefits', 'Vacation Earned',
          'Vacation Paid', 'Accrued Vacation $', 'Vacation Days Taken', 'Vacation Days Balance',
          'Last Pay Date', 'As Of',
        ];
      case 'salary_analysis':
        return ['Employee', 'Position', 'Company', 'Pay Rate', 'Pay Type', 'Effective Date', 'End Date', 'Notes'];
      case 'expense_reimbursement':
        return ['Employee', 'Claim ID', 'Paid Date', 'Expense Type', 'Receipts Amount', 'Claims Amount', 'Notes', 'Document'];
      case 'employee_basic_profile':
        return ['Name', 'Company', 'Current Position', 'Age'];
      default:
        return ['Data'];
    }
  };

  const getTableCells = (record: any) => {
    switch (selectedReportType) {
      case 'employee_directory':
        return [
          record.id || 'N/A',
          record.full_name || 'N/A',
          record.email || 'N/A',
          record.phone || 'N/A',
          record.status || 'N/A',
          record.position || 'N/A',
          record.department || 'N/A',
          record.company_name || 'N/A',
          formatDateString(record.hire_date)
        ];
      case 'employment_history':
        return [
          `${record.employee_name || 'N/A'} (${record.employee_id || 'N/A'})`,
          record.company_name || 'N/A',
          record.position || 'N/A',
          record.department || 'N/A',
          formatDateString(record.start_date),
          formatDateString(record.end_date),
          record.is_active ? 'Active' : 'Inactive',
          record.duration_days ? `${record.duration_days} days` : 'N/A'
        ];
      case 'leave_balance':
        return [
          `${record.employee_name || 'N/A'} (${record.employee_id || 'N/A'})`,
          record.vacation_entitlement?.toFixed(1) || '0.0',
          record.vacation_taken?.toFixed(1) || '0.0',
          record.vacation_balance?.toFixed(1) || '0.0',
          record.sick_entitlement?.toFixed(1) || '0.0',
          record.sick_taken?.toFixed(1) || '0.0',
          record.sick_balance?.toFixed(1) || '0.0'
        ];
      case 'leave_taken':
        return [
          `${record.employee_name || 'N/A'} (${record.employee_id || 'N/A'})`,
          `${record.leave_type_name} (${record.leave_type_code})`,
          formatDateString(record.start_date),
          formatDateString(record.end_date),
          record.days_taken || 0,
          record.status || 'N/A',
          record.reason || 'N/A'
        ];
      case 'vacation_pay_ledger':
        return [
          `${record.employee_name || 'N/A'} (${record.employee_id || 'N/A'})`,
          formatDateString(record.pay_date),
          record.gross_pay ?? 0,
          record.benefits ?? 0,
          record.vacation_paid ?? 0,
          record.vacation_percent ?? '',
          record.vacation_amount_earned ?? 0,
          record.vacation_balance ?? 0,
          record.vacation_taken_days ?? 0,
          record.vacation_taken_dates || '',
          record.vacation_balance_days ?? 0,
          record.sick_leave_taken_days ?? 0,
          record.sick_leave_taken_dates || '',
          record.sick_leave_balance ?? 0,
          record.opening_balance ?? 0,
        ];
      case 'vacation_accrual':
        return [
          `${record.employee_name || 'N/A'} (${record.employee_id || 'N/A'})`,
          record.vacation_percent != null ? record.vacation_percent / 100 : '',
          record.opening_balance ?? 0,
          record.ytd_gross ?? 0,
          record.ytd_benefits ?? 0,
          record.vacation_earned ?? 0,
          record.vacation_paid ?? 0,
          record.accrued_vacation ?? 0,
          record.vacation_taken_days ?? 0,
          record.vacation_balance_days ?? 0,
          formatDateString(record.last_pay_date),
          formatDateString(record.as_of_date),
        ];
        case 'salary_analysis':
          return [
            `${record.employee_name || 'N/A'} (${record.employee_id || 'N/A'})`,
            record.position || 'N/A',
            record.company_name || 'N/A',
            record.pay_rate ? new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(record.pay_rate) : 'N/A',
            record.pay_type || 'N/A',
            formatDateString(record.effective_date),
            formatDateString(record.end_date),
            record.notes || 'N/A'
          ];
        case 'expense_reimbursement':
          return [
            `${record.employee_name || 'N/A'} (${record.employee_id || 'N/A'})`,
            record.claim_id || 'N/A',
            formatDateString(record.paid_date),
            record.expense_type || 'N/A',
            record.receipts_amount ? new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(record.receipts_amount) : 'N/A',
            record.claims_amount ? new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(record.claims_amount) : 'N/A',
            record.notes || 'N/A',
            record.document_filename || 'N/A'
          ];
        case 'employee_basic_profile':
          return [
            record.name || 'N/A',
            record.company_name || 'N/A',
            record.current_position || 'N/A',
            record.age ?? 'N/A'
          ];
        default:
          return [JSON.stringify(record)];
    }
  };

  const handleRefresh = () => {
    handleApplyFilters();
  };


  const selectedReport = reportTypes.find((r) => r.type === selectedReportType);
  const SelectedIcon = getReportIcon(selectedReportType);
  const hasResults = !!reportSummary;
  const hasRows = reportData.length > 0;
  const isGroupedResult = !!(
    reportSummary?.group_by_applied && reportSummary.group_by_applied.length > 0
  );

  const renderResults = () => {
    if (loading || hasResults) {
      return (
        <ReportPreview
          reportType={selectedReportType}
          data={reportData}
          summary={reportSummary}
          loading={loading}
          isGrouped={isGroupedResult}
          appliedFilters={filters}
        />
      );
    }
    return (
      <Card className="items-center gap-2 px-6 py-16 text-center">
        <FileBarChart className="size-8 text-muted-foreground" />
        <p className="m-0 text-sm font-medium text-foreground">No report generated yet</p>
        <p className="m-0 text-sm text-muted-foreground">
          Configure your filters above and click Generate Report.
        </p>
      </Card>
    );
  };

  return (
    <div className="space-y-4 p-6">
      <div>
        <h1 className="m-0 text-2xl font-semibold tracking-tight text-foreground">HR Reports</h1>
        <p className="m-0 mt-1 text-sm text-muted-foreground">
          Generate, filter, and export operational HR reports
        </p>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <aside className="lg:sticky lg:top-4 lg:col-span-3">
          <ReportSelector
            reportTypes={reportTypes}
            onSelectReport={handleSelectReport}
            selectedReportType={selectedReportType}
            loading={typesLoading}
          />
        </aside>

        <section className="min-w-0 space-y-4 lg:col-span-9">
          {!selectedReport ? (
            <Card className="items-center gap-2 px-6 py-20 text-center">
              <FileText className="size-8 text-muted-foreground" />
              <p className="m-0 text-sm font-medium text-foreground">Select a report</p>
              <p className="m-0 text-sm text-muted-foreground">
                Choose a report from the catalog to configure its filters.
              </p>
            </Card>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    <SelectedIcon className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="m-0 text-lg font-semibold text-foreground">{selectedReport.name}</h2>
                    <p className="m-0 text-sm text-muted-foreground">{selectedReport.description}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" onClick={handleRefresh} disabled={loading || !hasResults}>
                    <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} /> Refresh
                  </Button>
                  <Button variant="outline" onClick={handlePrint} disabled={loading || !hasRows}>
                    <Printer className="size-4" /> Print
                  </Button>
                  {selectedReportType === 'vacation_pay_ledger' && (
                    <Button
                      variant="outline"
                      onClick={handlePrintIndividualVacationLedger}
                      disabled={loading || !hasRows}
                      title="Download PDF per employee (ZIP if multiple)"
                    >
                      <Users className="size-4" /> Employee PDFs
                    </Button>
                  )}
                  <Button onClick={() => handleExport('xlsx')} disabled={loading || !hasRows}>
                    <Download className="size-4" /> Export
                  </Button>
                </div>
              </div>

              <ReportFilters
                reportType={selectedReportType}
                filters={filters}
                onFiltersChange={handleFiltersChange}
                onApplyFilters={handleApplyFilters}
                onClearFilters={handleClearFilters}
                loading={loading}
                open={filtersOpen}
                onOpenChange={setFiltersOpen}
              />

              {renderResults()}
            </>
          )}
        </section>
      </div>

      <AppToast message={error} variant="error" onClose={closeError} />
    </div>
  );
}
