import { expect, test } from '@playwright/test'
import { adminInviteLink, register } from './steps.ts'

test('care: sheet, inline contacts, four item types, original and archive', async ({
  page,
}, info) => {
  await register(
    page,
    adminInviteLink(),
    'Care test',
    `care-${info.project.name}-${Date.now()}@example.com`,
  )
  const main = page.getByRole('main')
  await main.getByRole('link', { name: 'Назначения', exact: true }).click()
  await page.getByRole('button', { name: 'Добавить назначение', exact: true }).click()
  await page.getByLabel('Название', { exact: true }).fill('После консультации')
  await page.getByRole('button', { name: 'Добавить врача' }).click()
  await page.getByLabel('Имя или название').fill('Врач тестовый')
  await page.getByLabel('Специальность').fill('Терапевт')
  await page
    .locator('form')
    .filter({ has: page.getByLabel('Имя или название') })
    .getByRole('button', { name: 'Сохранить', exact: true })
    .click()
  await expect(page.getByLabel('Имя или название')).toHaveCount(0)
  await page.getByRole('button', { name: 'Добавить клинику' }).click()
  await page.getByLabel('Имя или название').fill('Клиника тестовая')
  await page.getByLabel('Адрес', { exact: true }).fill('Тестовый адрес')
  await page.getByLabel('Часовой пояс IANA').fill('Europe/Moscow')
  await page
    .locator('form')
    .filter({ has: page.getByLabel('Имя или название') })
    .getByRole('button', { name: 'Сохранить', exact: true })
    .click()
  await expect(page.getByLabel('Имя или название')).toHaveCount(0)
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await page.waitForURL(/\/care\/[^/]+$/)
  const sheetUrl = page.url()
  for (const [kind, title] of [
    ['medication', 'Препарат для теста'],
    ['lab', 'Анализ для теста'],
    ['procedure', 'Процедура для теста'],
    ['visit', 'Визит для теста'],
  ]) {
    await page.getByRole('button', { name: 'Добавить пункт', exact: true }).click()
    await page.getByLabel('Вид назначения').selectOption(kind)
    await page.getByLabel('Название', { exact: true }).fill(title)
    await page.getByLabel('Указания из назначения').fill('Указания из тестового документа')
    if (kind === 'medication') await page.getByLabel('Форма препарата').fill('Таблетки')
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
  }
  const files = page.getByRole('region', { name: 'Файлы', exact: true })
  await files.getByLabel('Прикрепить файл').setInputFiles({
    name: 'prescription.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==',
      'base64',
    ),
  })
  await files.getByRole('button', { name: 'Открыть', exact: true }).click()
  await expect(files.getByRole('img', { name: 'prescription.png' })).toBeVisible()
  const download = page.waitForEvent('download')
  await files.getByRole('button', { name: 'Скачать', exact: true }).click()
  expect((await download).suggestedFilename()).toBe('prescription.png')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Препарат для теста', exact: true })).toBeVisible()
  await expect(page.getByText('Врач: Врач тестовый', { exact: false })).toBeVisible()
  await page.screenshot({ path: info.outputPath('care-prescription.png'), fullPage: true })
  await main.getByRole('button', { name: 'В архив', exact: true }).last().click()
  await page.getByRole('button', { name: 'Да, в архив', exact: true }).click()
  await expect(page.getByText('Восстановите лист, чтобы менять его пункты.')).toBeVisible()
  await files.getByRole('button', { name: 'Открыть', exact: true }).click()
  await expect(files.getByRole('img', { name: 'prescription.png' })).toBeVisible()
  await page.getByRole('button', { name: 'Восстановить', exact: true }).click()
  await page.getByRole('button', { name: 'Восстановить', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Добавить пункт', exact: true })).toBeVisible()
  await files.getByRole('button', { name: 'Удалить файл', exact: true }).click()
  await files.getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(files.getByText('prescription.png', { exact: true })).toHaveCount(0)
  await page.goto(sheetUrl)
  await expect(page.getByRole('heading', { name: 'После консультации' })).toBeVisible()
})
