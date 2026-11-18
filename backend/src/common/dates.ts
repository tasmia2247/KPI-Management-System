import { env } from '../config/env.js';

/**
 * Date-only helpers. Business dates (cycle dates, task dates, reporting weeks)
 * are stored as 'YYYY-MM-DD' strings and compared in the configured company
 * timezone, so a server running in UTC still sees the right "today".
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Today's date in the company timezone. */
export function today(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: env.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function toUtc(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function addDays(date: string, days: number): string {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonths(date: string, months: number): string {
  const d = toUtc(date);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

export function diffDays(from: string, to: string): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000);
}

/** Day of week, 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(date: string): number {
  return toUtc(date).getUTCDay();
}

/** Monday that starts the reporting week containing `date`. */
export function weekStartOf(date: string): string {
  const dow = dayOfWeek(date);
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}

export function weekEndOf(weekStart: string): string {
  return addDays(weekStart, 6);
}

/**
 * Date on which the weekly update for the given reporting week is due.
 * `submissionDay` is 0 (Sunday) … 6 (Saturday); weeks run Monday–Sunday.
 */
export function submissionDeadline(
  weekStart: string,
  submissionDay: number,
): string {
  return addDays(weekStart, submissionDay === 0 ? 6 : submissionDay - 1);
}

/** All reporting-week start dates overlapping [from, to]. */
export function weeksBetween(from: string, to: string): string[] {
  const weeks: string[] = [];
  let w = weekStartOf(from);
  while (w <= to) {
    weeks.push(w);
    w = addDays(w, 7);
  }
  return weeks;
}
