import { useQuery } from '@tanstack/react-query'
import { api, type Schemas } from '@/api/client'
import { attempt } from '@/lib/errors'
import { useOfflineState } from '@/offline/store'

export type Prescription = Schemas['PrescriptionOut']
export type CareItem = Schemas['CareItemOut']
export type Doctor = Schemas['DoctorOut']
export type Clinic = Schemas['ClinicOut']
export const CARE_KEY = ['care']
export function useCareData() {
  const { online } = useOfflineState()
  return useQuery({
    queryKey: CARE_KEY,
    enabled: online,
    retry: false,
    queryFn: async () => {
      const [prescriptions, items, doctors, clinics] = await Promise.all([
        api.GET('/api/care/prescriptions'),
        api.GET('/api/care/items'),
        api.GET('/api/care/doctors'),
        api.GET('/api/care/clinics'),
      ])
      if (prescriptions.error || items.error || doctors.error || clinics.error)
        throw new Error('care unavailable')
      return {
        prescriptions: prescriptions.data,
        items: items.data,
        doctors: doctors.data,
        clinics: clinics.data,
      }
    },
  })
}
export type CareData = NonNullable<ReturnType<typeof useCareData>['data']>
export const saveDoctor = (id: string, body: Schemas['DoctorIn']) =>
  attempt(() =>
    api.PUT('/api/care/doctors/{record_id}', { params: { path: { record_id: id } }, body }),
  )
export const saveClinic = (id: string, body: Schemas['ClinicIn']) =>
  attempt(() =>
    api.PUT('/api/care/clinics/{record_id}', { params: { path: { record_id: id } }, body }),
  )
export const savePrescription = (id: string, body: Schemas['PrescriptionIn']) =>
  attempt(() =>
    api.PUT('/api/care/prescriptions/{record_id}', { params: { path: { record_id: id } }, body }),
  )
export const saveItem = (id: string, body: Schemas['CareItemIn']) =>
  attempt(() =>
    api.PUT('/api/care/items/{record_id}', { params: { path: { record_id: id } }, body }),
  )
export function archiveCare(kind: 'doctors' | 'clinics' | 'prescriptions' | 'items', id: string) {
  const options = { params: { path: { record_id: id } } }
  switch (kind) {
    case 'doctors':
      return attempt(() => api.DELETE('/api/care/doctors/{record_id}', options))
    case 'clinics':
      return attempt(() => api.DELETE('/api/care/clinics/{record_id}', options))
    case 'prescriptions':
      return attempt(() => api.DELETE('/api/care/prescriptions/{record_id}', options))
    case 'items':
      return attempt(() => api.DELETE('/api/care/items/{record_id}', options))
  }
}
