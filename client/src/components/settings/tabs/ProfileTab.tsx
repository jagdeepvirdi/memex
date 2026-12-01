import { useEffect, useState } from 'react'
import { UserRound } from 'lucide-react'
import { SettingsSection } from '../SettingsSection'
import { fetchProfile, saveProfile } from '../../../lib/api'
import type { Profile } from '../../../../../shared/types'
import type { Notify } from '../settingsTabs'

/**
 * "About me" and "this week" (Phase 11, S3): two short texts that Ask, Insights and Digest read so answers fit your life.
 * Written only here. Stays on this machine unless the sharing switch is on.
 */
export function ProfileTab({ notify }: { notify: Notify }) {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [about, setAbout] = useState('')
  const [now, setNow] = useState('')
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  const apply = (p: Profile) => { setProfile(p); setAbout(p.about); setNow(p.now) }
  useEffect(() => {
    fetchProfile().then(apply).catch(() => setFailed(true))
  }, [])

  if (failed) return <div role="alert" className="text-sm text-ink-muted">The profile couldn’t be loaded. If you just updated Memex, run <code>npm run migrate</code> and restart, then reload.</div>
  if (!profile) return <p className="text-sm text-ink-muted">Loading…</p>

  const max = profile.max
  const dirty = about !== profile.about || now !== profile.now

  const save = async (patch: { about?: string; now?: string; shareWithCloud?: boolean }, message: string) => {
    setSaving(true)
    try { apply(await saveProfile(patch)); notify.success(message) }
    catch { notify.error('Couldn’t save the profile. Try again.') }
    finally { setSaving(false) }
  }

  return (
    <div className="flex flex-col gap-10">
      <SettingsSection
        icon={<UserRound size={20} className="text-accent" />}
        title="About me and this week"
        description="Short notes Memex reads when it answers, so it knows who you are and what you are working on. Write what you would tell a new assistant: goals, projects, and what you want to be reminded of."
      >
        <label className="flex flex-col gap-2">
          <span className="text-sm font-medium text-ink">About me</span>
          <textarea
            value={about}
            onChange={e => setAbout(e.target.value)}
            maxLength={max}
            rows={6}
            placeholder="For example: I am learning to bake bread, planning a trip to Portugal in spring, and prefer short answers."
            className="w-full rounded-xl border border-white/10 bg-bg p-3 text-sm text-ink placeholder:text-ink-muted/40 focus:border-accent/50 outline-none"
          />
          <span className="text-[11px] text-ink-muted">{about.length} / {max}</span>
        </label>

        <label className="flex flex-col gap-2">
          <span className="text-sm font-medium text-ink">This week</span>
          <textarea
            value={now}
            onChange={e => setNow(e.target.value)}
            maxLength={max}
            rows={4}
            placeholder="What is on your mind right now: this week’s projects, deadlines, questions."
            className="w-full rounded-xl border border-white/10 bg-bg p-3 text-sm text-ink placeholder:text-ink-muted/40 focus:border-accent/50 outline-none"
          />
          <span className="text-[11px] text-ink-muted">
            {now.length} / {max}
            {profile.nowUpdatedAt && ` · last updated ${new Date(profile.nowUpdatedAt).toLocaleDateString()}`}
          </span>
          {profile.nowStale && (
            <p role="status" className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
              This hasn’t changed in over two weeks. Is it still what you are focused on?
            </p>
          )}
        </label>

        <button
          type="button"
          disabled={!dirty || saving}
          onClick={() => void save({ about, now }, 'Profile saved')}
          className="min-h-[44px] self-start rounded-xl bg-accent px-5 py-2 text-sm font-medium text-bg disabled:opacity-40"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </SettingsSection>

      <SettingsSection
        title="Privacy"
        description="By default this text only goes to AI that runs on your computer. A cloud AI never sees it unless you switch this on, and text that looks like a password or account number is always left out."
      >
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={profile.shareWithCloud}
            disabled={saving}
            onChange={e => void save({ shareWithCloud: e.target.checked }, e.target.checked ? 'Cloud AI may now see your profile' : 'Your profile stays on this machine')}
            className="mt-1 h-5 w-5 accent-accent"
          />
          <span className="text-sm text-ink">Let a cloud AI read my profile when it answers <span className="block text-xs text-ink-muted">Only used when a cloud provider is selected, cloud use is allowed, and Strict Local Mode is off.</span></span>
        </label>
      </SettingsSection>
    </div>
  )
}
