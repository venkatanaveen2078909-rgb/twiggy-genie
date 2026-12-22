'use client';

import { useState } from 'react';
import { ShieldCheck, Sparkles, UtensilsCrossed } from 'lucide-react';
import type { UserProfile } from './types';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];

export function AuthGate({ onAuthenticated }: { onAuthenticated: (user: UserProfile) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [diet, setDiet] = useState<'veg' | 'jain' | 'eggetarian' | 'nonveg'>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [city, setCity] = useState('Bengaluru');
  const [budget, setBudget] = useState('600');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (item: string) => {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  };

  async function submitAuth(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const endpoint = mode === 'login' ? '/api/session/login' : '/api/session/register';
      const payload =
        mode === 'login'
          ? { email, password }
          : {
              email,
              password,
              name: name || undefined,
              diet,
              allergens,
              city,
              budget: budget ? Number(budget) : null,
            };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? 'Authentication failed.');
        return;
      }
      onAuthenticated(data.user);
    } catch {
      setError('Network error while signing in.');
    } finally {
      setLoading(false);
    }
  }

  async function loginDemo() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/session/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'demo@twiggy.app', password: 'DemoPass123!' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? 'Demo login failed.');
        return;
      }
      onAuthenticated(data.user);
    } catch {
      setError('Unable to reach API server.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-orange-50 via-amber-50/40 to-stone-100 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl grid md:grid-cols-2 bg-white rounded-2xl shadow-xl border border-orange-100 overflow-hidden">
        <div className="bg-gradient-to-br from-orange-600 to-amber-600 text-white p-8 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 bg-white/15 px-3 py-1 rounded-full text-xs font-medium mb-6">
              <Sparkles className="w-3.5 h-3.5" />
              MCP-Native Food Commerce
            </div>
            <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2.5">
              <UtensilsCrossed className="w-7 h-7" />
              Twiggy Genie
            </h1>
            <p className="mt-3 text-orange-100 text-sm leading-relaxed">
              Conversational ordering backed by strict dietary, allergen, budget, and confirmation guardrails enforced in backend code over the Model Context Protocol.
            </p>
          </div>

          <div className="space-y-3 mt-8 text-xs text-orange-50">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Code-enforced Veg, Jain, Eggetarian &amp; Allergen protection</span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Mandatory preview_order &amp; explicit &gt;₹2,000 confirmation</span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Real-time order progression via Server-Sent Events</span>
            </div>
          </div>
        </div>

        <div className="p-8">
          <div className="flex gap-2 mb-6 bg-stone-100 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 py-1.5 text-sm font-medium rounded-md transition ${
                mode === 'login' ? 'bg-white shadow text-stone-900' : 'text-stone-600'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => setMode('register')}
              className={`flex-1 py-1.5 text-sm font-medium rounded-md transition ${
                mode === 'register' ? 'bg-white shadow text-stone-900' : 'text-stone-600'
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={submitAuth} className="space-y-3.5">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="w-full px-3 py-2 text-sm border border-stone-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3 py-2 text-sm border border-stone-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="w-full px-3 py-2 text-sm border border-stone-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>

            {mode === 'register' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as typeof diet)}
                      className="w-full px-3 py-2 text-sm border border-stone-200 rounded-lg bg-white"
                    >
                      <option value="veg">Veg</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-stone-200 rounded-lg bg-white"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Default Budget (₹ INR)
                  </label>
                  <input
                    type="number"
                    min={50}
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Allergens to Exclude
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => (
                      <button
                        type="button"
                        key={a}
                        onClick={() => toggleAllergen(a)}
                        className={`px-2.5 py-1 rounded-full text-xs border transition ${
                          allergens.includes(a)
                            ? 'bg-red-50 border-red-300 text-red-700 font-medium'
                            : 'bg-stone-50 border-stone-200 text-stone-600'
                        }`}
                      >
                        {a}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold rounded-lg transition disabled:opacity-50"
            >
              {loading ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>

          <div className="mt-4 pt-4 border-t border-stone-100">
            <button
              type="button"
              disabled={loading}
              onClick={loginDemo}
              className="w-full py-2 px-3 bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs font-medium rounded-lg transition"
            >
              One-Click Demo Login (demo@twiggy.app · Veg · No Peanuts · Bengaluru)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
