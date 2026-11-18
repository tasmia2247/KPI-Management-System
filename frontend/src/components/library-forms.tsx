"use client";

import { useState } from "react";
import type { Department, Designation, Kpi, Kra } from "@/lib/types";
import { Checkbox, Field, Input, Select, Textarea } from "./ui";

export interface KraValues {
  code: string;
  name: string;
  description: string;
  departmentIds: string[];
}

export interface KpiValues {
  code: string;
  kraId: string;
  name: string;
  description: string;
  measurementDefinition: string;
  unit: string;
  target: string;
  measurementType: Kpi["measurementType"];
  evidenceRequired: boolean;
  departmentIds: string[];
  designationIds: string[];
}

export const kraValues = (k?: Kra | null): KraValues => ({
  code: k?.code ?? "",
  name: k?.name ?? "",
  description: k?.description ?? "",
  departmentIds: k?.departmentIds ?? [],
});

export const kpiValues = (k?: Kpi | null, kraId = ""): KpiValues => ({
  code: k?.code ?? "",
  kraId: k?.kraId ?? kraId,
  name: k?.name ?? "",
  description: k?.description ?? "",
  measurementDefinition: k?.measurementDefinition ?? "",
  unit: k?.unit ?? "%",
  target: k?.target ?? "",
  measurementType: k?.measurementType ?? "PERCENTAGE_HIGHER_BETTER",
  evidenceRequired: k?.evidenceRequired ?? false,
  departmentIds: k?.departmentIds ?? [],
  designationIds: k?.designationIds ?? [],
});

function TagPicker({
  legend, options, value, onChange,
}: {
  legend: string; options: { id: string; label: string }[]; value: string[]; onChange: (ids: string[]) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1 text-xs font-medium text-slate-700">{legend}</legend>
      <div className="flex max-h-32 flex-wrap gap-x-4 gap-y-1 overflow-y-auto rounded-md border border-slate-200 p-2">
        {options.length === 0 && <span className="text-xs text-slate-500">None available</span>}
        {options.map((o) => (
          <Checkbox
            key={o.id}
            label={o.label}
            checked={value.includes(o.id)}
            onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))}
          />
        ))}
      </div>
    </fieldset>
  );
}

export function useForm<T>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const set = <K extends keyof T>(key: K, value: T[K]) => setValues((v) => ({ ...v, [key]: value }));
  return { values, set };
}

export function KraFields({
  values, set, departments,
}: {
  values: KraValues;
  set: <K extends keyof KraValues>(k: K, v: KraValues[K]) => void;
  departments: Department[];
}) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <Field label="Code" required><Input value={values.code} maxLength={30} onChange={(e) => set("code", e.target.value)} placeholder="KRA-ICT-01" /></Field>
        <Field label="Name" required><Input value={values.name} maxLength={200} onChange={(e) => set("name", e.target.value)} /></Field>
      </div>
      <Field label="Description"><Textarea value={values.description} maxLength={4000} onChange={(e) => set("description", e.target.value)} /></Field>
      <TagPicker
        legend="Relevant departments (helps managers search; not a restriction)"
        options={departments.filter((d) => d.isActive).map((d) => ({ id: d.id, label: d.name }))}
        value={values.departmentIds}
        onChange={(ids) => set("departmentIds", ids)}
      />
    </div>
  );
}

export function KpiFields({
  values, set, kras, departments, designations,
}: {
  values: KpiValues;
  set: <K extends keyof KpiValues>(k: K, v: KpiValues[K]) => void;
  kras: Kra[];
  departments: Department[];
  designations: Designation[];
}) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <Field label="Code" required><Input value={values.code} maxLength={30} onChange={(e) => set("code", e.target.value)} placeholder="KPI-ICT-NET" /></Field>
        <Field label="KRA" required>
          <Select value={values.kraId} onChange={(e) => set("kraId", e.target.value)}>
            <option value="">Select a KRA…</option>
            {kras.map((k) => <option key={k.id} value={k.id}>{k.code} — {k.name}</option>)}
          </Select>
        </Field>
      </div>
      <Field label="KPI name" required><Input value={values.name} maxLength={200} onChange={(e) => set("name", e.target.value)} /></Field>
      <Field label="Description"><Textarea rows={2} value={values.description} maxLength={4000} onChange={(e) => set("description", e.target.value)} /></Field>
      <Field label="Measurement definition" hint="How achievement is measured and verified.">
        <Textarea rows={2} value={values.measurementDefinition} maxLength={4000} onChange={(e) => set("measurementDefinition", e.target.value)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Unit"><Input value={values.unit} maxLength={40} onChange={(e) => set("unit", e.target.value)} /></Field>
        <Field label="Measurement type" hint={values.measurementType !== "PERCENTAGE_HIGHER_BETTER" ? "No approved scoring formula yet: cannot be assigned to tasks." : undefined}>
          <Select value={values.measurementType} onChange={(e) => set("measurementType", e.target.value as KpiValues["measurementType"])}>
            <option value="PERCENTAGE_HIGHER_BETTER">Percentage — higher is better</option>
            <option value="LOWER_BETTER">Lower is better</option>
            <option value="BINARY_MILESTONE">Binary / milestone</option>
          </Select>
        </Field>
        <div className="flex items-end pb-2">
          <Checkbox label="Evidence required" checked={values.evidenceRequired} onChange={(e) => set("evidenceRequired", e.target.checked)} />
        </div>
      </div>
      <Field label="Target / expected outcome"><Input value={values.target} maxLength={300} onChange={(e) => set("target", e.target.value)} /></Field>
      <TagPicker
        legend="Relevant departments (advisory)"
        options={departments.filter((d) => d.isActive).map((d) => ({ id: d.id, label: d.name }))}
        value={values.departmentIds}
        onChange={(ids) => set("departmentIds", ids)}
      />
      <TagPicker
        legend="Suggested designations (advisory — never forces identical KPIs)"
        options={designations.filter((d) => d.isActive).map((d) => ({ id: d.id, label: d.title }))}
        value={values.designationIds}
        onChange={(ids) => set("designationIds", ids)}
      />
    </div>
  );
}
