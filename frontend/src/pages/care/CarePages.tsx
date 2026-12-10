import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  archiveCare,
  CARE_KEY,
  useCareData,
  type CareItem,
  type Clinic,
  type Doctor,
} from '@/api/care'
import { FormError } from '@/components/form/fields'
import { Button } from '@/components/ui/button'
import { isoToDisplay } from '@/lib/dates'
import type { ErrorKey } from '@/lib/errors'
import { useOfflineState } from '@/offline/store'
import { FilesPanel } from '@/pages/labs/FilesPanel'
import { DirectoryForm, ItemForm, PrescriptionForm } from './careForms'

const CONTACT_KINDS = ['doctors', 'clinics'] as const

function QueryState({
  query,
  children,
}: {
  query: ReturnType<typeof useCareData>
  children: ReactNode
}) {
  const { t } = useTranslation()
  const { online } = useOfflineState()
  if (!online && !query.data) return <p role="status">{t('care.offline')}</p>
  if (query.isError && !query.data)
    return (
      <div role="alert" className="grid gap-3">
        <p>{t('care.failed')}</p>
        <Button className="min-h-11" onClick={() => void query.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    )
  if (query.isPending) return <p role="status">{t('common.loading')}</p>
  return (
    <>
      {!online && <p role="status">{t('care.offline')}</p>}
      {query.isError && (
        <div role="alert">
          <p>{t('care.failed')}</p>
          <Button className="min-h-11" onClick={() => void query.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      )}
      <fieldset disabled={!online || query.isError} className="contents">
        {children}
      </fieldset>
    </>
  )
}
function ArchiveButton({ kind, id }: { kind: Parameters<typeof archiveCare>[0]; id: string }) {
  const { t } = useTranslation()
  const { online } = useOfflineState()
  const cache = useQueryClient()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<ErrorKey>()
  async function archive() {
    if (!online) return
    setBusy(true)
    setFailure(undefined)
    const result = await archiveCare(kind, id)
    setBusy(false)
    if (result.failure) return setFailure(result.failure)
    await cache.invalidateQueries({ queryKey: CARE_KEY })
    setConfirm(false)
  }
  return (
    <div className="grid gap-2">
      <FormError failure={failure} />
      {confirm ? (
        <>
          <p>{t('care.archiveConfirm')}</p>
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" disabled={!online || busy} onClick={() => void archive()}>
              {t('care.confirmArchive')}
            </Button>
            <Button
              className="min-h-11"
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
              {t('care.cancel')}
            </Button>
          </div>
        </>
      ) : (
        <Button
          className="min-h-11"
          variant="ghost"
          disabled={!online}
          onClick={() => setConfirm(true)}
        >
          {t('care.archive')}
        </Button>
      )}
    </div>
  )
}
function ArchiveFilter({
  value,
  onChange,
}: {
  value: boolean
  onChange: (value: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex gap-2">
      <Button
        className="min-h-11"
        variant={value ? 'outline' : 'secondary'}
        aria-pressed={!value}
        onClick={() => onChange(false)}
      >
        {t('care.active')}
      </Button>
      <Button
        className="min-h-11"
        variant={value ? 'secondary' : 'outline'}
        aria-pressed={value}
        onClick={() => onChange(true)}
      >
        {t('care.archived')}
      </Button>
    </div>
  )
}
function ItemCard({ item, readOnly = false }: { item: CareItem; readOnly?: boolean }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  if (editing && !readOnly)
    return (
      <ItemForm item={item} onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />
    )
  return (
    <article className="grid gap-2 rounded-lg border p-4">
      <p className="text-sm text-muted-foreground">
        {t(`care.${item.kind}`)}
        {item.archived_at && ` · ${t('care.archived')}`}
      </p>
      <h3 className="font-semibold break-words">{item.title}</h3>
      {item.medication_form && <p className="break-words">{item.medication_form}</p>}
      {item.strength && <p className="break-words">{item.strength}</p>}
      {item.instructions && <p className="whitespace-pre-wrap break-words">{item.instructions}</p>}
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-11" variant="outline" onClick={() => setEditing(true)}>
            {t(item.archived_at ? 'care.restore' : 'care.edit')}
          </Button>
          {!item.archived_at && <ArchiveButton kind="items" id={item.id} />}
        </div>
      )}
    </article>
  )
}
export function CarePage() {
  const { t } = useTranslation()
  const query = useCareData()
  const navigate = useNavigate()
  const [adding, setAdding] = useState<'sheet' | 'item'>()
  const [archived, setArchived] = useState(false)
  const sheets = query.data?.prescriptions.filter((row) => Boolean(row.archived_at) === archived)
  const items = query.data?.items.filter(
    (row) => !row.prescription_id && Boolean(row.archived_at) === archived,
  )
  return (
    <div className="grid gap-5">
      <h1 className="text-2xl font-semibold">{t('care.title')}</h1>
      <QueryState query={query}>
        {query.data && (
          <>
            <Button className="min-h-11" asChild variant="outline">
              <Link to="/care/contacts">{t('care.contacts')}</Link>
            </Button>
            <ArchiveFilter value={archived} onChange={setArchived} />
            {!adding && !archived && (
              <Button className="min-h-11" onClick={() => setAdding('sheet')}>
                {t('care.newPrescription')}
              </Button>
            )}
            {adding === 'sheet' && (
              <PrescriptionForm
                data={query.data}
                onCancel={() => setAdding(undefined)}
                onSaved={(id) => void navigate({ to: '/care/$id', params: { id } })}
              />
            )}
            {sheets?.length === 0 && <p className="text-muted-foreground">{t('care.empty')}</p>}
            {sheets?.map((row) => (
              <Link
                key={row.id}
                to="/care/$id"
                params={{ id: row.id }}
                className="grid gap-1 rounded-lg border p-4"
              >
                <span className="font-semibold break-words">{row.title}</span>
                <span className="text-sm text-muted-foreground">
                  {isoToDisplay(row.local_date)}
                  {row.doctor_snapshot?.name && ` · ${row.doctor_snapshot.name}`}
                </span>
                {row.clinic_snapshot?.name && (
                  <span className="text-sm text-muted-foreground">{row.clinic_snapshot.name}</span>
                )}
              </Link>
            ))}
            <section className="grid gap-3">
              <h2 className="text-lg font-semibold">{t('care.standalone')}</h2>
              {!adding && !archived && (
                <Button className="min-h-11" variant="outline" onClick={() => setAdding('item')}>
                  {t('care.newItem')}
                </Button>
              )}
              {adding === 'item' && (
                <ItemForm
                  onCancel={() => setAdding(undefined)}
                  onSaved={() => setAdding(undefined)}
                />
              )}
              {items?.map((item) => (
                <ItemCard key={item.id} item={item} />
              ))}
              {items?.length === 0 && <p className="text-muted-foreground">{t('care.noItems')}</p>}
            </section>
          </>
        )}
      </QueryState>
    </div>
  )
}
export function PrescriptionPage() {
  const { id } = useParams({ from: '/app/care/$id' })
  return <PrescriptionDetails key={id} id={id} />
}
function PrescriptionDetails({ id }: { id: string }) {
  const { t } = useTranslation()
  const query = useCareData()
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [archivedItems, setArchivedItems] = useState(false)
  const row = query.data?.prescriptions.find((item) => item.id === id)
  const items = query.data?.items.filter(
    (item) => item.prescription_id === id && Boolean(item.archived_at) === archivedItems,
  )
  return (
    <div className="grid gap-5">
      <Link to="/care" className="text-sm underline">
        {t('care.title')}
      </Link>
      <QueryState query={query}>
        {query.data &&
          (row ? (
            <>
              <h1 className="text-2xl font-semibold break-words">{row.title}</h1>
              <p className="text-sm text-muted-foreground">
                {isoToDisplay(row.local_date)}
                {row.archived_at && ` · ${t('care.archived')}`}
              </p>
              {row.doctor_snapshot?.name && (
                <p>
                  {t('care.doctor')}: {row.doctor_snapshot.name}
                  {row.doctor_snapshot.specialty && ` · ${row.doctor_snapshot.specialty}`}
                </p>
              )}
              {row.clinic_snapshot?.name && (
                <p>
                  {t('care.clinic')}: {row.clinic_snapshot.name}
                  {row.clinic_snapshot.address && ` · ${row.clinic_snapshot.address}`}
                </p>
              )}
              {row.note && <p className="whitespace-pre-wrap break-words">{row.note}</p>}
              {editing ? (
                <PrescriptionForm
                  item={row}
                  data={query.data}
                  onCancel={() => setEditing(false)}
                  onSaved={() => setEditing(false)}
                />
              ) : (
                <Button className="min-h-11" variant="outline" onClick={() => setEditing(true)}>
                  {t(row.archived_at ? 'care.restore' : 'care.editPrescription')}
                </Button>
              )}
              <section className="grid gap-3">
                <h2 className="text-lg font-semibold">{t('care.items')}</h2>
                <ArchiveFilter value={archivedItems} onChange={setArchivedItems} />
                {row.archived_at ? (
                  <p className="text-muted-foreground">{t('care.restoreFirst')}</p>
                ) : (
                  !adding && (
                    <Button className="min-h-11" onClick={() => setAdding(true)}>
                      {t('care.newItem')}
                    </Button>
                  )
                )}
                {adding && !row.archived_at && (
                  <ItemForm
                    prescriptionId={id}
                    onCancel={() => setAdding(false)}
                    onSaved={() => setAdding(false)}
                  />
                )}
                {items?.map((item) => (
                  <ItemCard key={item.id} item={item} readOnly={Boolean(row.archived_at)} />
                ))}
                {items?.length === 0 && <p>{t('care.noItems')}</p>}
              </section>
              <FilesPanel prescriptionId={id} />
              {!row.archived_at && <ArchiveButton kind="prescriptions" id={id} />}
            </>
          ) : (
            <p role="alert">{t('care.notFound')}</p>
          ))}
      </QueryState>
    </div>
  )
}
export function CareContactsPage() {
  const { t } = useTranslation()
  const query = useCareData()
  const [kind, setKind] = useState<'doctors' | 'clinics'>('doctors')
  const [archived, setArchived] = useState(false)
  const [editing, setEditing] = useState<Doctor | Clinic | 'new'>()
  const rows = query.data?.[kind].filter((row) => Boolean(row.archived_at) === archived)
  return (
    <div className="grid gap-4">
      <Link to="/care" className="text-sm underline">
        {t('care.title')}
      </Link>
      <h1 className="text-2xl font-semibold">{t('care.contacts')}</h1>
      <QueryState query={query}>
        <div className="flex gap-2">
          {CONTACT_KINDS.map((value) => (
            <Button
              className="min-h-11"
              key={value}
              aria-pressed={kind === value}
              variant={kind === value ? 'secondary' : 'outline'}
              onClick={() => {
                setKind(value)
                setEditing(undefined)
              }}
            >
              {t(`care.${value}`)}
            </Button>
          ))}
        </div>
        <ArchiveFilter value={archived} onChange={setArchived} />
        {editing ? (
          <DirectoryForm
            key={editing === 'new' ? kind : editing.id}
            kind={kind}
            item={editing === 'new' ? undefined : editing}
            onCancel={() => setEditing(undefined)}
            onSaved={() => setEditing(undefined)}
          />
        ) : (
          !archived && (
            <Button className="min-h-11" onClick={() => setEditing('new')}>
              {t(kind === 'doctors' ? 'care.addDoctor' : 'care.addClinic')}
            </Button>
          )
        )}
        {rows?.map((row) => (
          <article key={row.id} className="grid gap-2 rounded-lg border p-4">
            <h2 className="font-semibold break-words">{row.name}</h2>
            {'specialty' in row && row.specialty && <p>{row.specialty}</p>}
            {'address' in row && row.address && <p className="break-words">{row.address}</p>}
            {'timezone' in row && row.timezone && <p>{row.timezone}</p>}
            {row.contact && <p className="break-words">{row.contact}</p>}
            {row.note && <p className="whitespace-pre-wrap break-words">{row.note}</p>}
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11" variant="outline" onClick={() => setEditing(row)}>
                {t(row.archived_at ? 'care.restore' : 'care.edit')}
              </Button>
              {!row.archived_at && <ArchiveButton kind={kind} id={row.id} />}
            </div>
          </article>
        ))}
        {rows?.length === 0 && <p>{t('care.noContacts')}</p>}
      </QueryState>
    </div>
  )
}
