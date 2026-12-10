import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { act } from 'react'
import { expect, it } from 'vitest'
import type { Schemas } from '@/api/client'
import { offlineState } from '@/offline/store'
import { callsTo, json, mockApi, type ApiCall } from '@/test/api'
import { renderApp } from '@/test/app'
import { anna } from '@/test/fixtures'

const id = '019a0000-0000-7000-8000-000000000014'
const stamp = {
  created_at: '2026-10-28T10:00:00Z',
  updated_at: '2026-10-28T10:00:00Z',
  archived_at: null,
}
const sheet: Schemas['PrescriptionOut'] = {
  ...stamp,
  id,
  title: 'Consultation',
  local_date: '2026-10-28',
  doctor_id: null,
  clinic_id: null,
  doctor_snapshot: null,
  clinic_snapshot: null,
  note: 'Original instructions',
}
function setup(initial = false) {
  const data = {
    prescriptions: initial ? [structuredClone(sheet)] : ([] as Schemas['PrescriptionOut'][]),
    items: [] as Schemas['CareItemOut'][],
    doctors: [] as Schemas['DoctorOut'][],
    clinics: [] as Schemas['ClinicOut'][],
  }
  let failure = false
  const routes: Parameters<typeof mockApi>[0] = {}
  for (const kind of ['prescriptions', 'items', 'doctors', 'clinics'] as const) {
    routes[`GET /api/care/${kind}`] = (call) => json(200, data[kind])(call)
    routes[`PUT /api/care/${kind}/*`] = (call) => {
      if (failure) return json(409, { detail: 'care_archived' })(call)
      const body = call.body as Record<string, unknown>
      const row = {
        ...stamp,
        ...body,
        id: call.path.split('/').at(-1),
        archived_at: body.archived ? stamp.created_at : null,
        doctor_snapshot: null,
        clinic_snapshot: null,
      }
      const rows = data[kind] as unknown as Record<string, unknown>[]
      const index = rows.findIndex((x) => x.id === row.id)
      if (index === -1) rows.push(row)
      else rows[index] = row
      return json(index === -1 ? 201 : 200, row)(call)
    }
    routes[`DELETE /api/care/${kind}/*`] = (call) => {
      const row = data[kind].find((x) => x.id === call.path.split('/').at(-1))
      if (row) row.archived_at = stamp.created_at
      return new Response(null, { status: 204 })
    }
  }
  routes[`GET /api/care/prescriptions/${id}/files`] = json(200, [])
  const calls = mockApi(routes)
  return {
    data,
    calls,
    setFailure: (value: boolean) => {
      failure = value
    },
  }
}

it('opens prescriptions, preserves drafts while adding a doctor and clinic inline', async () => {
  const { data, calls } = setup()
  await renderApp('/care', anna)
  await userEvent.click(await screen.findByRole('button', { name: 'Добавить назначение' }))
  await userEvent.type(screen.getByLabelText('Название'), 'Draft sheet')
  await userEvent.click(screen.getByRole('button', { name: 'Добавить врача' }))
  await userEvent.type(screen.getByLabelText('Имя или название'), 'Doctor A')
  await userEvent.type(screen.getByLabelText('Специальность'), 'Therapist')
  const doctorForm = screen.getByLabelText('Имя или название').closest('form')!
  await userEvent.click(within(doctorForm).getByRole('button', { name: 'Сохранить' }))
  await waitFor(() => expect(screen.getByLabelText('Врач')).toHaveValue(data.doctors[0].id))
  expect(screen.getByLabelText('Название')).toHaveValue('Draft sheet')
  await userEvent.click(screen.getByRole('button', { name: 'Добавить клинику' }))
  await userEvent.type(screen.getByLabelText('Имя или название'), 'Clinic A')
  await userEvent.type(screen.getByLabelText('Часовой пояс IANA'), 'Europe/Moscow')
  const clinicForm = screen.getByLabelText('Имя или название').closest('form')!
  await userEvent.click(within(clinicForm).getByRole('button', { name: 'Сохранить' }))
  await waitFor(() => expect(screen.getByLabelText('Клиника')).toHaveValue(data.clinics[0].id))
  await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
  expect(await screen.findByRole('heading', { name: 'Draft sheet' })).toBeInTheDocument()
  const body = callsTo(calls, 'PUT /api/care/prescriptions/*')[0].body
  expect(body).toMatchObject({
    title: 'Draft sheet',
    doctor_id: data.doctors[0].id,
    clinic_id: data.clinics[0].id,
  })
})

it.each([
  ['medication', 'Лекарство'],
  ['lab', 'Анализ'],
  ['procedure', 'Процедура'],
  ['visit', 'Визит'],
])('saves a %s item and hides irrelevant medication fields', async (kind, label) => {
  const { calls } = setup(true)
  await renderApp(`/care/${id}`, anna)
  await userEvent.click(await screen.findByRole('button', { name: 'Добавить пункт' }))
  await userEvent.selectOptions(screen.getByLabelText('Вид назначения'), kind)
  await userEvent.type(screen.getByLabelText('Название'), label)
  await userEvent.type(screen.getByLabelText('Указания из назначения'), 'Prescribed text')
  if (kind === 'medication') {
    await userEvent.type(screen.getByLabelText('Форма препарата'), 'Tablet')
    await userEvent.type(
      screen.getByLabelText('Концентрация или дозировка на упаковке'),
      'Package text',
    )
  }
  expect(Boolean(screen.queryByLabelText('Форма препарата'))).toBe(kind === 'medication')
  await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
  expect(await screen.findByRole('heading', { name: label })).toBeInTheDocument()
  expect(callsTo(calls, 'PUT /api/care/items/*')[0].body).toMatchObject({
    kind,
    prescription_id: id,
    instructions: 'Prescribed text',
    medication_form: kind === 'medication' ? 'Tablet' : null,
  })
})

it('keeps the UUID and draft after a rejected save', async () => {
  const { calls, setFailure } = setup()
  await renderApp('/care', anna)
  await userEvent.click(await screen.findByRole('button', { name: 'Добавить пункт' }))
  await userEvent.type(screen.getByLabelText('Название'), 'Retry item')
  setFailure(true)
  await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
  expect(await screen.findByText('Сначала восстановите запись из архива')).toBeInTheDocument()
  expect(screen.getByLabelText('Название')).toHaveValue('Retry item')
  setFailure(false)
  await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
  expect(await screen.findByRole('heading', { name: 'Retry item' })).toBeInTheDocument()
  const puts = callsTo(calls, 'PUT /api/care/items/*')
  expect(puts).toHaveLength(2)
  expect(puts[0].path).toBe(puts[1].path)
  expect(puts[1].body).toMatchObject({ prescription_id: null })
})

it('does not submit empty names or invalid dates', async () => {
  const { calls } = setup()
  await renderApp('/care', anna)
  await userEvent.click(await screen.findByRole('button', { name: 'Добавить назначение' }))
  await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
  expect(callsTo(calls, 'PUT /api/care/prescriptions/*')).toHaveLength(0)
  await userEvent.type(screen.getByLabelText('Название'), 'Valid title')
  await userEvent.clear(screen.getByLabelText('Дата назначения'))
  await userEvent.type(screen.getByLabelText('Дата назначения'), '31022026')
  await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
  expect(callsTo(calls, 'PUT /api/care/prescriptions/*')).toHaveLength(0)
})

it('archives with confirmation, keeps files, and restores a sheet', async () => {
  const { calls } = setup(true)
  await renderApp(`/care/${id}`, anna)
  await userEvent.click(await screen.findByRole('button', { name: 'В архив' }))
  expect(callsTo(calls, `DELETE /api/care/prescriptions/${id}`)).toHaveLength(0)
  await userEvent.click(screen.getByRole('button', { name: 'Отмена' }))
  await userEvent.click(screen.getByRole('button', { name: 'В архив' }))
  await userEvent.click(screen.getByRole('button', { name: 'Да, в архив' }))
  expect(await screen.findByText('Восстановите лист, чтобы менять его пункты.')).toBeInTheDocument()
  expect(screen.getByLabelText('Прикрепить файл')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Добавить пункт' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Восстановить' }))
  await userEvent.click(screen.getByRole('button', { name: 'Восстановить' }))
  expect(await screen.findByRole('button', { name: 'Добавить пункт' })).toBeInTheDocument()
})

it('archives and restores an item without changing its kind', async () => {
  const { data, calls } = setup(true)
  data.items.push({
    ...stamp,
    id: '019a0000-0000-7000-8000-000000000015',
    kind: 'lab',
    prescription_id: id,
    title: 'Blood test',
    instructions: null,
    medication_form: null,
    strength: null,
  })
  await renderApp(`/care/${id}`, anna)
  const article = within(
    (await screen.findByRole('heading', { name: 'Blood test' })).closest('article')!,
  )
  await userEvent.click(article.getByRole('button', { name: 'В архив' }))
  await userEvent.click(article.getByRole('button', { name: 'Да, в архив' }))
  await userEvent.click(screen.getByRole('button', { name: 'Архив' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Восстановить' }))
  expect(screen.getByLabelText('Вид назначения')).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Восстановить' }))
  await waitFor(() => expect(callsTo(calls, 'PUT /api/care/items/*')).toHaveLength(1))
  expect(callsTo(calls, 'PUT /api/care/items/*')[0].body).toMatchObject({
    kind: 'lab',
    prescription_id: id,
    archived: false,
  })
})

it.each(['doctors', 'clinics'] as const)(
  'creates, edits, archives and restores %s',
  async (kind) => {
    const { data } = setup()
    await renderApp('/care/contacts', anna)
    if (kind === 'clinics')
      await userEvent.click(await screen.findByRole('button', { name: 'Клиники' }))
    await userEvent.click(
      await screen.findByRole('button', {
        name: kind === 'doctors' ? 'Добавить врача' : 'Добавить клинику',
      }),
    )
    await userEvent.type(screen.getByLabelText('Имя или название'), 'Contact A')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    expect(await screen.findByRole('heading', { name: 'Contact A' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Изменить' }))
    await userEvent.type(screen.getByLabelText('Имя или название'), ' updated')
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    expect(await screen.findByRole('heading', { name: 'Contact A updated' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'В архив' }))
    await userEvent.click(screen.getByRole('button', { name: 'Да, в архив' }))
    await userEvent.click(screen.getByRole('button', { name: 'Архив' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Восстановить' }))
    await userEvent.click(
      within(screen.getByLabelText('Имя или название').closest('form')!).getByRole('button', {
        name: 'Восстановить',
      }),
    )
    await waitFor(() => expect(data[kind][0].archived_at).toBeNull())
  },
)

it('shows load failure instead of empty state and allows retry', async () => {
  let failed = true
  mockApi({
    'GET /api/care/*': (call) =>
      failed ? json(503, { detail: 'file_storage_unavailable' })(call) : json(200, [])(call),
  })
  await renderApp('/care', anna)
  expect(await screen.findByText('Не удалось загрузить назначения')).toBeInTheDocument()
  expect(screen.queryByText('Назначений в этом списке пока нет')).not.toBeInTheDocument()
  failed = false
  await userEvent.click(screen.getByRole('button', { name: 'Повторить' }))
  expect(await screen.findByText('Назначений в этом списке пока нет')).toBeInTheDocument()
})

it('preserves the draft on connection loss without making a write', async () => {
  const { calls } = setup(true)
  await renderApp(`/care/${id}`, anna)
  await userEvent.click(await screen.findByRole('button', { name: 'Добавить пункт' }))
  await userEvent.type(screen.getByLabelText('Название'), 'Offline draft')
  act(() => offlineState.setOnline(false))
  expect(await screen.findByText('Назначения доступны при подключении к сети.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled()
  expect(screen.getByLabelText('Название')).toHaveValue('Offline draft')
  act(() => offlineState.setOnline(true))
  expect(screen.getByLabelText('Название')).toHaveValue('Offline draft')
  expect(calls.filter((call: ApiCall) => call.method === 'PUT')).toHaveLength(0)
})

it('shows missing sheet and uses the prescription attachment endpoint', async () => {
  const { calls } = setup(true)
  await renderApp(`/care/${id}`, anna)
  await screen.findByLabelText('Прикрепить файл')
  expect(callsTo(calls, `GET /api/care/prescriptions/${id}/files`)).toHaveLength(1)
  expect(calls.filter((call) => call.path.startsWith('/api/lab-reports/'))).toHaveLength(0)
})
