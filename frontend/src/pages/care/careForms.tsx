import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import {
  CARE_KEY,
  saveClinic,
  saveDoctor,
  saveItem,
  savePrescription,
  type CareData,
  type CareItem,
  type Clinic,
  type Doctor,
  type Prescription,
} from '@/api/care'
import { useUser } from '@/auth/useSession'
import { DateField } from '@/components/form/DateField'
import { FormError, SelectField, TextField } from '@/components/form/fields'
import { message } from '@/components/form/validation'
import { Button } from '@/components/ui/button'
import { isRealDate, today } from '@/lib/dates'
import type { ErrorKey } from '@/lib/errors'
import { uuidv7 } from '@/lib/uuid'
import { useOfflineState } from '@/offline/store'

const title = z
  .string()
  .trim()
  .min(1, message('validation.required'))
  .max(120, message('validation.careLength'))
const short = z.string().trim().max(120, message('validation.careLength'))
const contact = z.string().trim().max(300, message('validation.careLength'))
const note = z.string().trim().max(2000, message('validation.careLength'))
const directorySchema = z.object({
  name: title,
  specialty: short,
  address: contact,
  contact,
  timezone: z.string().max(100, message('validation.careLength')),
  note,
})
const prescriptionSchema = z.object({
  title,
  date: z.string().refine(isRealDate, message('validation.careDate')),
  doctor_id: z.string(),
  clinic_id: z.string(),
  note,
})
const kinds = ['medication', 'lab', 'procedure', 'visit'] as const
const itemSchema = z.object({
  title,
  kind: z.enum(kinds),
  instructions: note,
  medication_form: short,
  strength: short,
})
const blank = (value: string) => value.trim() || null

export function DirectoryForm({
  kind,
  item,
  onSaved,
  onCancel,
}: {
  kind: 'doctors' | 'clinics'
  item?: Doctor | Clinic
  onSaved: (id: string) => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const { online } = useOfflineState()
  const cache = useQueryClient()
  const id = useRef(item?.id ?? uuidv7())
  const [failure, setFailure] = useState<ErrorKey>()
  const form = useForm<z.infer<typeof directorySchema>>({
    resolver: zodResolver(directorySchema),
    defaultValues: {
      name: item?.name ?? '',
      specialty: item && 'specialty' in item ? (item.specialty ?? '') : '',
      address: item && 'address' in item ? (item.address ?? '') : '',
      contact: item?.contact ?? '',
      timezone: item && 'timezone' in item ? (item.timezone ?? '') : '',
      note: item?.note ?? '',
    },
  })
  async function submit(value: z.infer<typeof directorySchema>) {
    if (!online) return setFailure('errors.network')
    setFailure(undefined)
    const common = {
      name: value.name,
      contact: blank(value.contact),
      note: blank(value.note),
      archived: false,
    }
    const result =
      kind === 'doctors'
        ? await saveDoctor(id.current, { ...common, specialty: blank(value.specialty) })
        : await saveClinic(id.current, {
            ...common,
            address: blank(value.address),
            timezone: blank(value.timezone),
          })
    if (result.failure) return setFailure(result.failure)
    await cache.invalidateQueries({ queryKey: CARE_KEY })
    onSaved(id.current)
  }
  const fields =
    kind === 'doctors'
      ? (['name', 'specialty', 'contact', 'note'] as const)
      : (['name', 'address', 'contact', 'timezone', 'note'] as const)
  return (
    <form
      className="grid gap-4 rounded-lg border p-4"
      noValidate
      onSubmit={(event) => void form.handleSubmit(submit)(event)}
    >
      <h2 className="text-lg font-semibold">
        {t(kind === 'doctors' ? 'care.doctor' : 'care.clinic')}
      </h2>
      <FormError failure={failure} />
      {fields.map((field) => (
        <TextField
          key={field}
          label={t(`care.${field}`)}
          error={form.formState.errors[field]?.message}
          {...form.register(field)}
        />
      ))}
      <Button className="min-h-11" type="submit" disabled={!online || form.formState.isSubmitting}>
        {t(item?.archived_at ? 'care.restore' : 'common.save')}
      </Button>
      <Button className="min-h-11" type="button" variant="ghost" onClick={onCancel}>
        {t('care.cancel')}
      </Button>
    </form>
  )
}

export function PrescriptionForm({
  item,
  data,
  onSaved,
  onCancel,
}: {
  item?: Prescription
  data: CareData
  onSaved: (id: string) => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const user = useUser()
  const { online } = useOfflineState()
  const cache = useQueryClient()
  const id = useRef(item?.id ?? uuidv7())
  const [failure, setFailure] = useState<ErrorKey>()
  const [adding, setAdding] = useState<'doctors' | 'clinics'>()
  const form = useForm<z.infer<typeof prescriptionSchema>>({
    resolver: zodResolver(prescriptionSchema),
    defaultValues: {
      title: item?.title ?? '',
      date: item?.local_date ?? today(user.timezone),
      doctor_id: item?.doctor_id ?? '',
      clinic_id: item?.clinic_id ?? '',
      note: item?.note ?? '',
    },
  })
  async function submit(value: z.infer<typeof prescriptionSchema>) {
    if (!online) return setFailure('errors.network')
    setFailure(undefined)
    const result = await savePrescription(id.current, {
      title: value.title,
      local_date: value.date,
      doctor_id: blank(value.doctor_id),
      clinic_id: blank(value.clinic_id),
      note: blank(value.note),
      archived: false,
    })
    if (result.failure) return setFailure(result.failure)
    await cache.invalidateQueries({ queryKey: CARE_KEY })
    onSaved(id.current)
  }
  return (
    <section className="grid gap-4">
      <form
        className="grid gap-4 rounded-lg border p-4"
        noValidate
        onSubmit={(event) => void form.handleSubmit(submit)(event)}
      >
        <h2 className="text-lg font-semibold">
          {t(item ? 'care.editPrescription' : 'care.newPrescription')}
        </h2>
        <FormError failure={failure} />
        <TextField
          label={t('care.titleField')}
          error={form.formState.errors.title?.message}
          {...form.register('title')}
        />
        <Controller
          name="date"
          control={form.control}
          render={({ field }) => (
            <DateField
              label={t('care.date')}
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              error={form.formState.errors.date?.message}
            />
          )}
        />
        <Controller
          name="doctor_id"
          control={form.control}
          render={({ field }) => (
            <SelectField label={t('care.doctor')} {...field}>
              <option value="">{t('care.none')}</option>
              {data.doctors
                .filter((row) => !row.archived_at || row.id === item?.doctor_id)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.id === item?.doctor_id
                      ? (item.doctor_snapshot?.name ?? row.name)
                      : row.name}
                  </option>
                ))}
            </SelectField>
          )}
        />
        <Button
          className="min-h-11"
          type="button"
          variant="outline"
          disabled={!online || Boolean(adding) || form.formState.isSubmitting}
          onClick={() => setAdding('doctors')}
        >
          {t('care.addDoctor')}
        </Button>
        <Controller
          name="clinic_id"
          control={form.control}
          render={({ field }) => (
            <SelectField label={t('care.clinic')} {...field}>
              <option value="">{t('care.none')}</option>
              {data.clinics
                .filter((row) => !row.archived_at || row.id === item?.clinic_id)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.id === item?.clinic_id
                      ? (item.clinic_snapshot?.name ?? row.name)
                      : row.name}
                  </option>
                ))}
            </SelectField>
          )}
        />
        <Button
          className="min-h-11"
          type="button"
          variant="outline"
          disabled={!online || Boolean(adding) || form.formState.isSubmitting}
          onClick={() => setAdding('clinics')}
        >
          {t('care.addClinic')}
        </Button>
        <TextField
          label={t('care.note')}
          error={form.formState.errors.note?.message}
          {...form.register('note')}
        />
        <Button
          className="min-h-11"
          type="submit"
          disabled={!online || Boolean(adding) || form.formState.isSubmitting}
        >
          {t(item?.archived_at ? 'care.restore' : 'common.save')}
        </Button>
        <Button className="min-h-11" type="button" variant="ghost" onClick={onCancel}>
          {t('care.cancel')}
        </Button>
      </form>
      {adding && (
        <DirectoryForm
          key={adding}
          kind={adding}
          onCancel={() => setAdding(undefined)}
          onSaved={(newId) => {
            form.setValue(adding === 'doctors' ? 'doctor_id' : 'clinic_id', newId)
            setAdding(undefined)
          }}
        />
      )}
    </section>
  )
}

export function ItemForm({
  item,
  prescriptionId,
  onSaved,
  onCancel,
}: {
  item?: CareItem
  prescriptionId?: string
  onSaved: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const { online } = useOfflineState()
  const cache = useQueryClient()
  const id = useRef(item?.id ?? uuidv7())
  const [failure, setFailure] = useState<ErrorKey>()
  const form = useForm<z.infer<typeof itemSchema>>({
    resolver: zodResolver(itemSchema),
    defaultValues: {
      title: item?.title ?? '',
      kind: item?.kind ?? 'medication',
      instructions: item?.instructions ?? '',
      medication_form: item?.medication_form ?? '',
      strength: item?.strength ?? '',
    },
  })
  const kind = useWatch({ control: form.control, name: 'kind' })
  async function submit(value: z.infer<typeof itemSchema>) {
    if (!online) return setFailure('errors.network')
    setFailure(undefined)
    const result = await saveItem(id.current, {
      prescription_id: item?.prescription_id ?? prescriptionId ?? null,
      kind: value.kind,
      title: value.title,
      instructions: blank(value.instructions),
      medication_form: value.kind === 'medication' ? blank(value.medication_form) : null,
      strength: value.kind === 'medication' ? blank(value.strength) : null,
      archived: false,
    })
    if (result.failure) return setFailure(result.failure)
    await cache.invalidateQueries({ queryKey: CARE_KEY })
    onSaved()
  }
  return (
    <form
      className="grid gap-4 rounded-lg border p-4"
      noValidate
      onSubmit={(event) => void form.handleSubmit(submit)(event)}
    >
      <h2 className="text-lg font-semibold">{t(item ? 'care.editItem' : 'care.newItem')}</h2>
      <FormError failure={failure} />
      <SelectField label={t('care.kind')} disabled={Boolean(item)} {...form.register('kind')}>
        {kinds.map((value) => (
          <option key={value} value={value}>
            {t(`care.${value}`)}
          </option>
        ))}
      </SelectField>
      <TextField
        label={t('care.titleField')}
        error={form.formState.errors.title?.message}
        {...form.register('title')}
      />
      {kind === 'medication' && (
        <>
          <TextField
            label={t('care.medication_form')}
            error={form.formState.errors.medication_form?.message}
            {...form.register('medication_form')}
          />
          <TextField
            label={t('care.strength')}
            error={form.formState.errors.strength?.message}
            {...form.register('strength')}
          />
        </>
      )}
      <TextField
        label={t('care.instructions')}
        error={form.formState.errors.instructions?.message}
        {...form.register('instructions')}
      />
      <Button className="min-h-11" type="submit" disabled={!online || form.formState.isSubmitting}>
        {t(item?.archived_at ? 'care.restore' : 'common.save')}
      </Button>
      <Button className="min-h-11" type="button" variant="ghost" onClick={onCancel}>
        {t('care.cancel')}
      </Button>
    </form>
  )
}
