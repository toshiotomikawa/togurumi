import { EditActions, EditFeedback, EditField, Paragraphs } from '../components/EditableContent'
import { saveAll, useEditableContent } from '../hooks/useEditableContent'
import { useLocale } from '../hooks/useLocale'
import { TOGURUMI_EMAIL, TOGURUMI_INSTAGRAM, TOGURUMI_INSTAGRAM_DM, TOGURUMI_YOUTUBE } from '../lib/togurumi'

function InstagramIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="4.25" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="17.4" cy="6.7" r="1.2" fill="currentColor" />
    </svg>
  )
}

// Outline, same 2px stroke and color as the Instagram and e-mail icons beside it.
function YouTubeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.5" y="5" width="19" height="14" rx="4.5" />
      <path d="m10 9 5 3-5 3Z" />
    </svg>
  )
}

function MailIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  )
}

function CommissionIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {/* One open four-point star plus two small crosses: the old small stars were tiny closed
          shapes whose 2px outlines filled in and read as bold. */}
      <path d="M11 3.5c.7 4.2 2.8 6.3 7 7-4.2.7-6.3 2.8-7 7-.7-4.2-2.8-6.3-7-7 4.2-.7 6.3-2.8 7-7Z" />
      <path d="M19 15.5v4M17 17.5h4" />
      <path d="M18.5 3v3M17 4.5h3" />
    </svg>
  )
}

function ContactPage() {
  const { messages, locale } = useLocale()
  const about = useEditableContent('about', locale, messages.about, messages.contentEditor.draftRestored)
  const contact = useEditableContent('contact', locale, messages.contact, messages.contentEditor.draftRestored)

  const editing = about.editing || contact.editing
  const saving = about.saving || contact.saving
  const canEdit = about.canEdit
  // A refused save or an error in either section is shown before a success in the other.
  const feedback = [about.feedback, contact.feedback].find((item) => item?.kind === 'error') ?? about.feedback ?? contact.feedback
  const contactMethods = [
    {
      id: 'instagram',
      label: contact.content.instagram,
      value: '@togurumi',
      href: TOGURUMI_INSTAGRAM,
      external: true,
      iconClassName: 'contact-card__icon--instagram',
      icon: <InstagramIcon />,
    },
    {
      id: 'youtube',
      label: contact.content.youtube,
      value: '@togurumi',
      href: TOGURUMI_YOUTUBE,
      external: true,
      iconClassName: 'contact-card__icon--youtube',
      icon: <YouTubeIcon />,
    },
    {
      id: 'email',
      label: contact.content.email,
      value: TOGURUMI_EMAIL,
      href: `mailto:${TOGURUMI_EMAIL}`,
      external: false,
      iconClassName: 'contact-card__icon--email',
      icon: <MailIcon />,
    },
  ]

  function startEditing() {
    about.startEditing()
    contact.startEditing()
  }

  function cancelEditing() {
    about.cancelEditing()
    contact.cancelEditing()
  }

  // Both sections end their waiting edits at once, before either request goes out.
  function save() {
    return saveAll([about, contact], messages.contentEditor)
  }

  return (
    <div className={`page page--contact${about.ready && contact.ready ? '' : ' content-pending'}`}>
      {editing && about.draft ? (
        <section className="contact-hero contact-hero--editing">
          <div className="content-editor__fields">
            <EditField
              label={messages.contentEditor.fields.eyebrow}
              value={about.draft.eyebrow}
              readOnly={about.saving}
              onChange={(value) => about.updateField('eyebrow', value)}
            />
            <EditField
              label={messages.contentEditor.fields.title}
              value={about.draft.title}
              readOnly={about.saving}
              onChange={(value) => about.updateField('title', value)}
            />
            <EditField
              label={messages.contentEditor.fields.intro}
              value={about.draft.intro}
              multiline
              readOnly={about.saving}
              onChange={(value) => about.updateField('intro', value)}
            />
          </div>
        </section>
      ) : (
        <section className="contact-hero">
          <span className="contact-hero__eyebrow editable-text">{about.content.eyebrow}</span>
          <h1 className="contact-hero__title editable-text">{about.content.title}</h1>
          <div className="contact-hero__intro editable-text">
            <Paragraphs text={about.content.intro} />
          </div>
        </section>
      )}

      {canEdit && (
        <EditActions
          editLabel={messages.contentEditor.editButton}
          saveLabel={messages.contentEditor.save}
          cancelLabel={messages.contentEditor.cancel}
          editing={editing}
          saving={saving}
          onEdit={startEditing}
          onSave={() => void save()}
          onCancel={cancelEditing}
        />
      )}

      <EditFeedback feedback={feedback} />

      <div className="contact-story-grid">
        {editing && about.draft ? (
          <section className="contact-story-card contact-story-card--editing">
            <div className="content-editor__fields">
              <EditField
                label={messages.contentEditor.fields.storyHeading}
                value={about.draft.storyHeading}
                readOnly={about.saving}
                onChange={(value) => about.updateField('storyHeading', value)}
              />
              <EditField
                label={messages.contentEditor.fields.storyBody}
                value={about.draft.storyBody}
                multiline
                readOnly={about.saving}
                onChange={(value) => about.updateField('storyBody', value)}
              />
            </div>
          </section>
        ) : (
          <section className="contact-story-card">
            <h2 className="contact-story-card__title editable-text">{about.content.storyHeading}</h2>
            <div className="contact-story-card__body editable-text">
              <Paragraphs text={about.content.storyBody} />
            </div>
          </section>
        )}

        {editing && about.draft ? (
          <section className="contact-story-card contact-story-card--editing">
            <div className="content-editor__fields">
              <EditField
                label={messages.contentEditor.fields.whyHeading}
                value={about.draft.whyHeading}
                readOnly={about.saving}
                onChange={(value) => about.updateField('whyHeading', value)}
              />
              <EditField
                label={messages.contentEditor.fields.whyBody}
                value={about.draft.whyBody}
                multiline
                readOnly={about.saving}
                onChange={(value) => about.updateField('whyBody', value)}
              />
            </div>
          </section>
        ) : (
          <section className="contact-story-card">
            <h2 className="contact-story-card__title editable-text">{about.content.whyHeading}</h2>
            <div className="contact-story-card__body editable-text">
              <Paragraphs text={about.content.whyBody} />
            </div>
          </section>
        )}

        {editing && about.draft ? (
          <section className="contact-story-card contact-story-card--editing contact-story-card--wide">
            <div className="content-editor__fields">
              <EditField
                label={messages.contentEditor.fields.nameHeading}
                value={about.draft.nameHeading}
                readOnly={about.saving}
                onChange={(value) => about.updateField('nameHeading', value)}
              />
              <EditField
                label={messages.contentEditor.fields.nameBody}
                value={about.draft.nameBody}
                multiline
                readOnly={about.saving}
                onChange={(value) => about.updateField('nameBody', value)}
              />
            </div>
          </section>
        ) : (
          <section className="contact-story-card contact-story-card--wide">
            <h2 className="contact-story-card__title editable-text">{about.content.nameHeading}</h2>
            <div className="contact-story-card__body editable-text">
              <Paragraphs text={about.content.nameBody} />
            </div>
          </section>
        )}
      </div>

      <section
        className="section contact-channels"
        aria-labelledby={editing && contact.draft ? undefined : 'contact-channels-heading'}
      >
        {editing && contact.draft ? (
          <div className="content-editor__fields">
            <EditField
              label={messages.contentEditor.fields.title}
              value={contact.draft.title}
              readOnly={contact.saving}
              onChange={(value) => contact.updateField('title', value)}
            />
            <EditField
              label={messages.contentEditor.fields.intro}
              value={contact.draft.intro}
              multiline
              readOnly={contact.saving}
              onChange={(value) => contact.updateField('intro', value)}
            />
            <EditField
              label={messages.contentEditor.fields.instagram}
              value={contact.draft.instagram}
              readOnly={contact.saving}
              onChange={(value) => contact.updateField('instagram', value)}
            />
            <EditField
              label={messages.contentEditor.fields.youtube}
              value={contact.draft.youtube}
              readOnly={contact.saving}
              onChange={(value) => contact.updateField('youtube', value)}
            />
            <EditField
              label={messages.contentEditor.fields.email}
              value={contact.draft.email}
              readOnly={contact.saving}
              onChange={(value) => contact.updateField('email', value)}
            />
            <EditField
              label={messages.contentEditor.fields.commissions}
              value={contact.draft.commissions}
              readOnly={contact.saving}
              onChange={(value) => contact.updateField('commissions', value)}
            />
            <EditField
              label={messages.contentEditor.fields.commissionsBody}
              value={contact.draft.commissionsBody}
              multiline
              readOnly={contact.saving}
              onChange={(value) => contact.updateField('commissionsBody', value)}
            />
          </div>
        ) : (
          <>
            <div className="contact-channels__intro">
              <h2 id="contact-channels-heading" className="contact-channels__title editable-text">
                {contact.content.title}
              </h2>
              <div className="contact-channels__body editable-text">
                <Paragraphs text={contact.content.intro} />
              </div>
            </div>

            <ul className="contact-list">
              {contactMethods.map((method) => (
                <li key={method.id}>
                  <a
                    className="card contact-card contact-card--link"
                    href={method.href}
                    target={method.external ? '_blank' : undefined}
                    rel={method.external ? 'noopener noreferrer' : undefined}
                  >
                    <span className={`contact-card__icon ${method.iconClassName}`} aria-hidden="true">
                      {method.icon}
                    </span>
                    <span className="contact-card__content">
                      <span className="contact-card__label editable-text">{method.label}</span>
                      <span className="contact-card__value">{method.value}</span>
                      {method.external ? (
                        <span className="contact-card__external">{messages.faq.opensExternally}</span>
                      ) : null}
                    </span>
                  </a>
                </li>
              ))}
            </ul>

            <a
              className="card contact-commission contact-commission--link"
              href={TOGURUMI_INSTAGRAM_DM}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="contact-card__icon contact-card__icon--commissions" aria-hidden="true">
                <CommissionIcon />
              </span>
              <span className="contact-card__content">
                <span className="contact-commission__title editable-text">{contact.content.commissions}</span>
                <span className="contact-commission__body contact-commission__body--text editable-text">
                  {contact.content.commissionsBody}
                </span>
                <span className="contact-card__external">{messages.faq.opensExternally}</span>
              </span>
            </a>
          </>
        )}
      </section>
    </div>
  )
}

export default ContactPage
