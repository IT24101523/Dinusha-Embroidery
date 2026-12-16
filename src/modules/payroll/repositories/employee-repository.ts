import { supabaseAdmin, formatSupabaseError } from '@/lib/supabase/admin';
import {
  EmployeeEntity,
  NON_EPF_NUMBER_START,
  isNonEpfEmployee,
} from '../domain/entities';
import { EmployeeFormData, NonEpfEmployeeFormData } from '../domain/validation';

const OPTIONAL_HR_COLUMNS = [
  'marital_status',
  'gn_division',
  'educational_qualifications',
  'other_details',
] as const;

function hasMissingHrColumnError(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return OPTIONAL_HR_COLUMNS.some((col) => msg.includes(col));
}

function stripOptionalHrColumns<T extends Record<string, unknown>>(row: T): T {
  const copy = { ...row };
  for (const col of OPTIONAL_HR_COLUMNS) {
    delete copy[col];
  }
  return copy;
}

export class EmployeeRepository {
  async getAllEmployees(includeInactive = false): Promise<EmployeeEntity[]> {
    let query = supabaseAdmin
      .from('employees')
      .select('*')
      .order('epf_no', { ascending: true });

    if (!includeInactive) {
      query = query.eq('is_active', true);
    }

    const { data, error } = await query;

    if (error) {
      console.error('[EmployeeRepository] getAllEmployees error:', error);
      throw new Error(`Failed to load employees: ${error.message}`);
    }

    return (data || []).map(this.mapToEntity);
  }

  async getEmployeeById(id: string): Promise<EmployeeEntity | null> {
    const { data, error } = await supabaseAdmin
      .from('employees')
      .select('*')
      .eq('id', id)
      .single();

    if (error) {
      if (error.code === 'PGRST116') return null;
      throw new Error(`Employee not found: ${error.message}`);
    }

    return data ? this.mapToEntity(data) : null;
  }

  async createEmployee(payload: EmployeeFormData): Promise<EmployeeEntity> {
    const normalizedNic = (payload.nic || '').trim().toUpperCase();
    const { data: existingByEpfOrNic } = await supabaseAdmin
      .from('employees')
      .select('id, epf_no, nic, full_name, is_active')
      .or(`epf_no.eq.${payload.epfNo},nic.eq.${normalizedNic}`);

    if (existingByEpfOrNic && existingByEpfOrNic.length > 0) {
      const epfConflict = existingByEpfOrNic.find((r) => Number(r.epf_no) === payload.epfNo);
      const nicConflict = existingByEpfOrNic.find(
        (r) => String(r.nic || '').trim().toUpperCase() === normalizedNic
      );
      const hit = epfConflict || nicConflict;
      if (hit) {
        const label = epfConflict
          ? `EPF No #${payload.epfNo}`
          : `NIC ${normalizedNic}`;
        if (!hit.is_active) {
          throw new Error(
            `${label} is still held by removed employee "${hit.full_name}" in the "Former / Removed Staff" archive. Open "Former / Removed Staff" and click "Delete Forever" (or "Restore") to free ${label}.`
          );
        }
        throw new Error(
          `${label} is already registered to active employee "${hit.full_name}".`
        );
      }
    }

    const insertRow = {
      epf_no: payload.epfNo,
      initials: payload.initials || null,
      surname: payload.surname || null,
      full_name: payload.fullName,
      dob: payload.dob || null,
      gender: payload.gender || null,
      marital_status: payload.maritalStatus || null,
      nic: payload.nic,
      address: payload.address || null,
      gn_division: payload.gnDivision || null,
      phone: payload.phone || null,
      emergency_phone: payload.emergencyPhone || null,
      educational_qualifications: payload.educationalQualifications || null,
      other_details: payload.otherDetails || null,
      role: payload.role,
      department: payload.department || 'නිෂ්පාදන අංශය',
      grade: payload.grade || null,
      bank_name: payload.bankName || null,
      account_no: payload.accountNo || null,
      basic_salary: payload.basicSalary,
      joined_date: payload.joinedDate || null,
      photo_url: payload.photoUrl || null,
      has_nic_copy: payload.hasNicCopy ?? false,
      has_birth_certificate: payload.hasBirthCertificate ?? false,
      has_gramasewaka_cert: payload.hasGramasewakaCert ?? false,
      has_police_report: payload.hasPoliceReport ?? false,
      has_medical_report: payload.hasMedicalReport ?? false,
      has_appointment_letter: payload.hasAppointmentLetter ?? false,
      is_active: payload.isActive ?? true,
    };

    let { data, error } = await supabaseAdmin
      .from('employees')
      .insert([insertRow])
      .select()
      .single();

    if (error && hasMissingHrColumnError(error)) {
      const retry = await supabaseAdmin
        .from('employees')
        .insert([stripOptionalHrColumns(insertRow)])
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      console.error('[EmployeeRepository] createEmployee error:', error);
      throw new Error(formatSupabaseError(error));
    }

    return this.mapToEntity(data);
  }

  async updateEmployee(id: string, payload: Partial<EmployeeFormData>): Promise<EmployeeEntity> {
    const updateData: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (payload.epfNo !== undefined) updateData.epf_no = payload.epfNo;
    if (payload.initials !== undefined) updateData.initials = payload.initials;
    if (payload.surname !== undefined) updateData.surname = payload.surname;
    if (payload.fullName !== undefined) updateData.full_name = payload.fullName;
    if (payload.dob !== undefined) updateData.dob = payload.dob;
    if (payload.gender !== undefined) updateData.gender = payload.gender;
    if (payload.maritalStatus !== undefined) updateData.marital_status = payload.maritalStatus || null;
    if (payload.nic !== undefined) updateData.nic = payload.nic;
    if (payload.address !== undefined) updateData.address = payload.address;
    if (payload.gnDivision !== undefined) updateData.gn_division = payload.gnDivision || null;
    if (payload.phone !== undefined) updateData.phone = payload.phone;
    if (payload.emergencyPhone !== undefined) updateData.emergency_phone = payload.emergencyPhone;
    if (payload.educationalQualifications !== undefined) {
      updateData.educational_qualifications = payload.educationalQualifications || null;
    }
    if (payload.otherDetails !== undefined) updateData.other_details = payload.otherDetails || null;
    if (payload.role !== undefined) updateData.role = payload.role;
    if (payload.department !== undefined) updateData.department = payload.department;
    if (payload.grade !== undefined) updateData.grade = payload.grade;
    if (payload.bankName !== undefined) updateData.bank_name = payload.bankName;
    if (payload.accountNo !== undefined) updateData.account_no = payload.accountNo;
    if (payload.basicSalary !== undefined) updateData.basic_salary = payload.basicSalary;
    if (payload.joinedDate !== undefined) updateData.joined_date = payload.joinedDate;
    if (payload.photoUrl !== undefined) updateData.photo_url = payload.photoUrl;
    if (payload.hasNicCopy !== undefined) updateData.has_nic_copy = payload.hasNicCopy;
    if (payload.hasBirthCertificate !== undefined) updateData.has_birth_certificate = payload.hasBirthCertificate;
    if (payload.hasGramasewakaCert !== undefined) updateData.has_gramasewaka_cert = payload.hasGramasewakaCert;
    if (payload.hasPoliceReport !== undefined) updateData.has_police_report = payload.hasPoliceReport;
    if (payload.hasMedicalReport !== undefined) updateData.has_medical_report = payload.hasMedicalReport;
    if (payload.hasAppointmentLetter !== undefined) updateData.has_appointment_letter = payload.hasAppointmentLetter;
    if (payload.isActive !== undefined) updateData.is_active = payload.isActive;

    let { data, error } = await supabaseAdmin
      .from('employees')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error && hasMissingHrColumnError(error)) {
      const retry = await supabaseAdmin
        .from('employees')
        .update(stripOptionalHrColumns(updateData))
        .eq('id', id)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      console.error('[EmployeeRepository] updateEmployee error:', error);
      throw new Error(formatSupabaseError(error));
    }

    return this.mapToEntity(data);
  }

  async createNonEpfEmployee(payload: NonEpfEmployeeFormData): Promise<EmployeeEntity> {
    const { data: maxRows } = await supabaseAdmin
      .from('employees')
      .select('epf_no')
      .gte('epf_no', NON_EPF_NUMBER_START)
      .order('epf_no', { ascending: false })
      .limit(1);

    const lastNo =
      maxRows && maxRows.length > 0 ? Number(maxRows[0].epf_no) : NON_EPF_NUMBER_START;
    const nextNonEpfNo = Math.max(NON_EPF_NUMBER_START, lastNo) + 1;

    const { data, error } = await supabaseAdmin
      .from('employees')
      .insert([
        {
          epf_no: nextNonEpfNo,
          full_name: payload.fullName.trim(),
          nic: `NON-EPF-${nextNonEpfNo}`,
          role: payload.role.trim(),
          department: payload.department || 'නිෂ්පාදන අංශය',
          basic_salary: payload.basicSalary,
          is_active: true,
        },
      ])
      .select('*')
      .single();

    if (error) {
      console.error('[EmployeeRepository] createNonEpfEmployee error:', error);
      throw new Error(formatSupabaseError(error));
    }

    return this.mapToEntity(data);
  }

  async deleteEmployeeWithReason(id: string, reason: string, notes?: string): Promise<void> {
    const { error } = await supabaseAdmin
      .from('employees')
      .update({
        is_active: false,
        deletion_reason: reason,
        deletion_notes: notes || null,
        deleted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (error) {
      throw new Error(`Failed to remove employee: ${error.message}`);
    }
  }

  async permanentlyDeleteEmployee(id: string): Promise<void> {
    const { error } = await supabaseAdmin
      .from('employees')
      .delete()
      .eq('id', id);

    if (error) {
      throw new Error(`Failed to permanently delete employee: ${error.message}`);
    }
  }

  private mapToEntity(row: Record<string, unknown>): EmployeeEntity {
    return {
      id: String(row.id),
      epfNo: Number(row.epf_no),
      initials: row.initials ? String(row.initials) : null,
      surname: row.surname ? String(row.surname) : null,
      fullName: String(row.full_name),
      dob: row.dob ? String(row.dob) : null,
      gender: row.gender ? String(row.gender) : null,
      maritalStatus: row.marital_status ? String(row.marital_status) : null,
      nic: String(row.nic),
      address: row.address ? String(row.address) : null,
      gnDivision: row.gn_division ? String(row.gn_division) : null,
      phone: row.phone ? String(row.phone) : null,
      emergencyPhone: row.emergency_phone ? String(row.emergency_phone) : null,
      educationalQualifications: row.educational_qualifications
        ? String(row.educational_qualifications)
        : null,
      otherDetails: row.other_details ? String(row.other_details) : null,
      role: String(row.role),
      department: String(row.department || 'නිෂ්පාදන අංශය'),
      grade: row.grade ? String(row.grade) : null,
      bankName: row.bank_name ? String(row.bank_name) : null,
      accountNo: row.account_no ? String(row.account_no) : null,
      basicSalary: Number(row.basic_salary || 0),
      joinedDate: row.joined_date ? String(row.joined_date) : null,
      photoUrl: row.photo_url ? String(row.photo_url) : null,
      hasNicCopy: Boolean(row.has_nic_copy),
      hasBirthCertificate: Boolean(row.has_birth_certificate),
      hasGramasewakaCert: Boolean(row.has_gramasewaka_cert),
      hasPoliceReport: Boolean(row.has_police_report),
      hasMedicalReport: Boolean(row.has_medical_report),
      hasAppointmentLetter: Boolean(row.has_appointment_letter),
      deletionReason: row.deletion_reason ? String(row.deletion_reason) : null,
      deletionNotes: row.deletion_notes ? String(row.deletion_notes) : null,
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      isNonEpf: isNonEpfEmployee({
        epfNo: Number(row.epf_no),
        nic: row.nic ? String(row.nic) : null,
      }),
      isActive: Boolean(row.is_active),
      createdAt: row.created_at ? String(row.created_at) : undefined,
      updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    };
  }
}

export const employeeRepository = new EmployeeRepository();
