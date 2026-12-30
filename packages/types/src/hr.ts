import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const shiftSchema = z
  .object({
    userId: z.string().min(1),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    note: z.string().max(200).optional(),
  })
  .refine((v) => new Date(v.endsAt) > new Date(v.startsAt), {
    message: "A shift must end after it starts",
    path: ["endsAt"],
  });
export type ShiftDto = z.infer<typeof shiftSchema>;

export const leaveTypeSchema = z.enum(["ANNUAL", "SICK", "UNPAID", "OTHER"]);
export const leaveRequestSchema = z
  .object({
    branchId: z.string().min(1),
    type: leaveTypeSchema.default("ANNUAL"),
    startDate: isoDate,
    endDate: isoDate,
    reason: z.string().max(300).optional(),
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: "End date cannot be before start date",
    path: ["endDate"],
  });
export type LeaveRequestDto = z.infer<typeof leaveRequestSchema>;

export const leaveDecisionSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
});

export const staffPaySchema = z.object({
  payType: z.enum(["MONTHLY", "HOURLY"]),
  rate: z.coerce.number().min(0),
  // HOURLY only: hours in one day beyond this are overtime. Omit for no overtime rule.
  overtimeAfterHours: z.coerce.number().positive().max(24).nullable().optional(),
  overtimeMultiplier: z.coerce.number().min(1).max(5).optional(),
  // MONTHLY with a rota: grace in minutes before lateness is deducted (omit = off), and whether a rostered
  // day with no clock-in and no approved leave costs a day's pay.
  lateGraceMinutes: z.coerce.number().int().min(0).max(240).nullable().optional(),
  deductAbsence: z.boolean().optional(),
});
export type StaffPayDto = z.infer<typeof staffPaySchema>;

export const payrollRunSchema = z
  .object({ periodStart: isoDate, periodEnd: isoDate })
  .refine((v) => v.periodEnd >= v.periodStart, {
    message: "Period end cannot be before start",
    path: ["periodEnd"],
  })
  .refine(
    (v) => Date.parse(v.periodEnd) - Date.parse(v.periodStart) < 93 * 86_400_000,
    { message: "A payroll run covers at most 3 months", path: ["periodEnd"] },
  );
export type PayrollRunDto = z.infer<typeof payrollRunSchema>;

const money = z.coerce.number().min(0).max(10_000_000);
export const payrollLineAdjustSchema = z
  .object({
    allowances: money.optional(),
    bonus: money.optional(),
    advanceRecovery: money.optional(),
    otherDeductions: money.optional(),
    adjustmentNote: z.string().trim().max(200).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type PayrollLineAdjustDto = z.infer<typeof payrollLineAdjustSchema>;

export const payrollPaySchema = z.object({
  method: z.enum(["CASH", "BANK_TRANSFER", "UPI", "OTHER"]),
  reference: z.string().trim().max(100).optional(),
});
export type PayrollPayDto = z.infer<typeof payrollPaySchema>;
