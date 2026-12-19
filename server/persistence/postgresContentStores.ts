import type { Pool, PoolClient, QueryResultRow } from 'pg'
import {
  FaqError,
  getFaqDefaults,
  isFaqLocale,
  normalizeFaqUpdate,
  type FaqContent,
} from '../faq.js'
import {
  assertSiteContentVersion,
  getSiteContentDefaults,
  isSiteContentLocale,
  isSiteContentSection,
  normalizeSiteContentUpdate,
  SiteContentError,
  type SiteContentValues,
} from '../siteContent.js'
import type { FaqStore, SiteContentStore } from './contracts.js'

type DatabaseClient = Pool | PoolClient
type ContentRow = QueryResultRow & { content: Record<string, unknown> }

export class PostgresSiteContentStore implements SiteContentStore {
  constructor(private readonly db: DatabaseClient) {}

  async get(locale: string, section: string): Promise<SiteContentValues> {
    if (!isSiteContentLocale(locale)) throw new SiteContentError('invalid_locale')
    if (!isSiteContentSection(section)) throw new SiteContentError('invalid_section')

    const result = await this.db.query<ContentRow>(
      'SELECT content FROM site_content WHERE locale = $1 AND section = $2',
      [locale, section],
    )
    return { ...getSiteContentDefaults(locale, section), ...(result.rows[0]?.content ?? {}) } as SiteContentValues
  }

  async update(locale: string, section: string, content: unknown, baseVersion: string | undefined): Promise<SiteContentValues> {
    if (!isSiteContentLocale(locale)) throw new SiteContentError('invalid_locale')
    if (!isSiteContentSection(section)) throw new SiteContentError('invalid_section')
    const next = normalizeSiteContentUpdate(section, content)

    const result = await this.db.query<ContentRow>(
      'SELECT content FROM site_content WHERE locale = $1 AND section = $2',
      [locale, section],
    )
    const stored = result.rows[0]?.content
    assertSiteContentVersion({ ...getSiteContentDefaults(locale, section), ...(stored ?? {}) } as SiteContentValues, baseVersion)

    // Written only if the row is still exactly what was checked, so of two saves that started
    // from the same version, the second finds the row changed and is refused.
    const written = stored
      ? await this.db.query(
        `UPDATE site_content SET content = $3::jsonb, updated_at = now()
         WHERE locale = $1 AND section = $2 AND content = $4::jsonb
         RETURNING locale`,
        [locale, section, JSON.stringify(next), JSON.stringify(stored)],
      )
      : await this.db.query(
        `INSERT INTO site_content (locale, section, content)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (locale, section) DO NOTHING
         RETURNING locale`,
        [locale, section, JSON.stringify(next)],
      )
    if (written.rows.length === 0) throw new SiteContentError('content_changed')
    return next
  }
}

export class PostgresFaqStore implements FaqStore {
  constructor(private readonly db: DatabaseClient) {}

  async get(locale: string): Promise<FaqContent> {
    if (!isFaqLocale(locale)) throw new FaqError('invalid_locale')
    const result = await this.db.query<ContentRow>('SELECT content FROM faq_content WHERE locale = $1', [locale])
    return (result.rows[0]?.content as FaqContent | undefined) ?? getFaqDefaults(locale)
  }

  async update(locale: string, content: unknown): Promise<FaqContent> {
    if (!isFaqLocale(locale)) throw new FaqError('invalid_locale')
    const next = normalizeFaqUpdate(content)
    await this.db.query(
      `INSERT INTO faq_content (locale, content)
       VALUES ($1, $2::jsonb)
       ON CONFLICT (locale) DO UPDATE SET content = EXCLUDED.content, updated_at = now()`,
      [locale, JSON.stringify(next)],
    )
    return next
  }
}
