import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, LogOut } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { allergens, cities, diets, type Profile } from '../../contracts/src/index.js'
import { Brand, Feast } from './Art'
import { api, problem, allergenName, dietName, type Account } from './api'

function Preferences({ profile }: { profile?: Profile }) {
  const [city, setCity] = useState<string>(profile?.city ?? cities[0])
  return (
    <>
      <div className="pair">
        <label>
          City
          <select name="city" defaultValue={city} onChange={(e) => setCity(e.target.value)}>
            {cities.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Diet
          <select name="diet" defaultValue={profile?.diet}>
            {diets.map((value) => (
              <option value={value} key={value}>
                {dietName[value]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Delivery address
        <input
          name="address"
          autoComplete="street-address"
          required
          maxLength={300}
          defaultValue={profile?.address}
          placeholder="Flat, street and area"
        />
      </label>
      <details className="coordinates">
        <summary>Delivery coordinates (optional)</summary>
        <p>We use the city centre for ETA if you leave both blank.</p>
        <div className="pair" key={city}>
          <label>
            Latitude
            <input
              name="lat"
              type="number"
              step="any"
              min="-90"
              max="90"
              defaultValue={city === profile?.city ? profile.lat : undefined}
            />
          </label>
          <label>
            Longitude
            <input
              name="lng"
              type="number"
              step="any"
              min="-180"
              max="180"
              defaultValue={city === profile?.city ? profile.lng : undefined}
            />
          </label>
        </div>
      </details>
      <label>
        Order limit (₹)
        <input
          name="budget"
          type="number"
          min="1"
          max="1000000"
          required
          defaultValue={profile?.budget ?? 500}
        />
      </label>
      <fieldset>
        <legend>Allergies</legend>
        <div className="chips">
          {allergens.map((name) => (
            <label key={name} className="chip">
              <input
                name="allergens"
                type="checkbox"
                value={name}
                defaultChecked={profile?.allergens.includes(name)}
              />
              <Check size={14} />
              {allergenName(name)}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  )
}

function readProfile(form: FormData) {
  const coords = [form.get('lat'), form.get('lng')]
  if (!!coords[0] !== !!coords[1]) throw new Error('Enter both coordinates or leave both blank.')
  return {
    city: form.get('city'),
    diet: form.get('diet'),
    address: form.get('address'),
    allergens: form.getAll('allergens'),
    budget: Number(form.get('budget')),
    ...(coords[0] ? { lat: Number(coords[0]), lng: Number(coords[1]) } : {}),
  }
}

export function ProfileEditor({
  user,
  onSave,
  signOut,
  hasCart,
}: {
  user: Account
  onSave: (account: Account) => void
  signOut: () => Promise<void>
  hasCart: boolean
}) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    try {
      const updated = await api<Account>('profile', readProfile(new FormData(e.currentTarget)), 'PUT')
      onSave(updated)
    } catch (err) {
      setError(problem(err))
    } finally {
      setSaving(false)
    }
  }
  return (
    <form onSubmit={save}>
      <p className="muted wrap">{user.email}</p>
      <Preferences profile={user.profile} />
      {hasCart && <p className="notice">Saving preferences will clear your current cart and preview.</p>}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={saving}>
        {saving ? 'Saving…' : 'Save preferences'}
      </button>
      <button
        type="button"
        className="subtle"
        disabled={saving}
        onClick={() => signOut().catch((err) => setError(problem(err)))}
      >
        <LogOut size={17} />
        Sign out
      </button>
    </form>
  )
}

export function Auth({ onLogin }: { onLogin: (user: Account) => void }) {
  const [step, setStep] = useState<'login' | 'signup' | 'profile'>('login')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const login = step === 'login'
  const details = step === 'profile'
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    if (step === 'signup') {
      setStep('profile')
      setShow(false)
      return
    }
    setSending(true)
    try {
      onLogin(
        await api<Account>(login ? 'auth/login' : 'auth/signup', {
          email,
          password,
          ...(!login && { profile: readProfile(new FormData(e.currentTarget)) }),
        }),
      )
    } catch (err) {
      setError(problem(err))
    } finally {
      setSending(false)
    }
  }
  return (
    <main className="auth">
      <section className="poster">
        <Brand />
        <div className="intro">
          <h1>
            A little magic
            <br />
            at <em>mealtime.</em>
          </h1>
          <p>
            From “kuch spicy” to your usual. Tell Genie what you’re craving and get a meal that fits your
            tastes and budget.
          </p>
        </div>
        <Feast />
      </section>
      <section className="access">
        <div className="access-inner">
          {details && (
            <button
              className="subtle back"
              onClick={() => {
                setStep('signup')
                setError('')
              }}
            >
              <ArrowLeft size={16} />
              Account details
            </button>
          )}
          <h2>{login ? 'Welcome back' : details ? 'Make it yours' : 'Meet your Genie'}</h2>
          <p className="muted">
            {login
              ? 'Sign in to pick up where you left off.'
              : details
                ? 'Set your delivery details and food preferences.'
                : 'Create an account to start ordering.'}
          </p>
          <form onSubmit={submit}>
            {details ? (
              <Preferences />
            ) : (
              <>
                <label>
                  Email address
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                <label>
                  Password
                  <div className="password">
                    <input
                      type={show ? 'text' : 'password'}
                      name="password"
                      autoComplete={login ? 'current-password' : 'new-password'}
                      placeholder={login ? 'Enter password' : 'At least 8 characters'}
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="icon"
                      aria-label={show ? 'Hide password' : 'Show password'}
                      onClick={() => setShow(!show)}
                    >
                      {show ? <EyeOff /> : <Eye />}
                    </button>
                  </div>
                </label>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <button disabled={sending} className="primary">
              {sending ? 'Please wait…' : login ? 'Sign in' : details ? 'Create account' : 'Continue'}
              <ArrowRight size={18} />
            </button>
          </form>
          {!details && (
            <p className="ask">
              {login ? 'New to Twiggy?' : 'Already have an account?'}{' '}
              <button
                className="text-link"
                onClick={() => {
                  setStep(login ? 'signup' : 'login')
                  setError('')
                  setShow(false)
                }}
              >
                {login ? 'Create an account' : 'Sign in'}
              </button>
            </p>
          )}
        </div>
      </section>
    </main>
  )
}
