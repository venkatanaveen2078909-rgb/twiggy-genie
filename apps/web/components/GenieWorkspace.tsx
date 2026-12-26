'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import {
  LogOut,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UtensilsCrossed,
} from 'lucide-react';
import { AuthGate } from './AuthGate';
import { CartAndTrackerSidebar } from './CartAndTrackerSidebar';
import { ToolTracePanel } from './ToolTracePanel';
import { VoiceControls } from './VoiceControls';
import type { CartData, OrderData, UserProfile } from './types';

const QUICK_PROMPTS = [
  'Find spicy options under ₹400 in my city',
  'Kuch teekha aur sasta jaldi bhejo',
  'Show my usual order',
  'Track my last order',
];

const ALLERGEN_OPTIONS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];

export function GenieWorkspace() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [cart, setCart] = useState<CartData | null>(null);
  const [activeOrder, setActiveOrder] = useState<OrderData | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  const [input, setInput] = useState('');
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [sseBanner, setSseBanner] = useState<string | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [editDiet, setEditDiet] = useState<UserProfile['diet']>('veg');
  const [editAllergens, setEditAllergens] = useState<string[]>([]);
  const [editBudget, setEditBudget] = useState('');
  const [editCity, setEditCity] = useState('Bengaluru');
  const [editAddress, setEditAddress] = useState('');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const transport = useMemo(() => new DefaultChatTransport({ api: '/api/chat' }), []);

  const { messages, sendMessage, status, error, setMessages } = useChat({
    transport,
    onFinish: ({ message }) => {
      void refreshCartAndOrders();
      const text = message.parts
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join(' ');
      const convId = conversationIdRef.current;
      if (convId && text) {
        void fetch(`/api/proxy/conversations/${convId}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'assistant', content: text }),
        });
      }
      if (ttsEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window && text) {
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(text.slice(0, 300)));
      }
    },
  });

  useEffect(() => {
    conversationIdRef.current = conversationId;
  }, [conversationId]);

  async function loadLatestConversation() {
    const res = await fetch('/api/proxy/conversations');
    if (!res.ok) return;
    const data = await res.json();
    const latest = Array.isArray(data.conversations) ? data.conversations[0] : null;
    if (!latest?.id) return;

    const detailRes = await fetch(`/api/proxy/conversations/${latest.id}`);
    if (!detailRes.ok) return;
    const detail = await detailRes.json();
    setConversationId(detail.conversation.id);
    const restored = (detail.conversation.messages ?? []).map(
      (m: { id: string; role: 'user' | 'assistant' | 'system'; content: string }) => ({
        id: m.id,
        role: m.role,
        parts: [{ type: 'text' as const, text: m.content }],
      })
    );
    setMessages(restored);
  }

  async function ensureConversation(firstText: string): Promise<string | null> {
    if (conversationIdRef.current) return conversationIdRef.current;
    const res = await fetch('/api/proxy/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: firstText.slice(0, 60) || 'New Order Chat' }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const id = data.conversation?.id ?? null;
    setConversationId(id);
    conversationIdRef.current = id;
    return id;
  }

  async function sendTrackedMessage(text: string) {
    const convId = await ensureConversation(text);
    if (convId) {
      void fetch(`/api/proxy/conversations/${convId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'user', content: text }),
      });
    }
    void sendMessage({ text });
  }

  async function handleNewChat() {
    setConversationId(null);
    conversationIdRef.current = null;
    setMessages([]);
  }

  async function refreshCartAndOrders() {
    const [cartRes, ordersRes] = await Promise.all([
      fetch('/api/proxy/cart'),
      fetch('/api/proxy/orders'),
    ]);
    if (cartRes.ok) {
      const c = await cartRes.json();
      setCart(c.cart);
    }
    if (ordersRes.ok) {
      const o = await ordersRes.json();
      if (Array.isArray(o.orders) && o.orders.length > 0) {
        setActiveOrder(o.orders[0]);
      }
    }
  }

  useEffect(() => {
    fetch('/api/session/me')
      .then(async (res) => {
        if (res.ok) {
          const data = await res.json();
          setUser(data.user);
          setEditDiet(data.user.diet);
          setEditAllergens(data.user.allergens ?? []);
          setEditCity(data.user.city);
          setEditBudget(data.user.budgetInr ? String(data.user.budgetInr) : '');
          setEditAddress(data.user.deliveryAddress ?? '');
          await Promise.all([refreshCartAndOrders(), loadLatestConversation()]);
        }
      })
      .finally(() => setCheckingAuth(false));
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sseBanner]);

  async function handleAuthenticated(u: UserProfile) {
    setUser(u);
    setEditDiet(u.diet);
    setEditAllergens(u.allergens ?? []);
    setEditCity(u.city);
    setEditBudget(u.budgetInr ? String(u.budgetInr) : '');
    setEditAddress(u.deliveryAddress ?? '');
    setConversationId(null);
    conversationIdRef.current = null;
    setMessages([]);
    await Promise.all([refreshCartAndOrders(), loadLatestConversation()]);
  }

  async function handleLogout() {
    await fetch('/api/session/logout', { method: 'POST' });
    setUser(null);
    setCart(null);
    setActiveOrder(null);
    setConversationId(null);
    conversationIdRef.current = null;
    setMessages([]);
  }

  async function handleQuickAddDish(dishId: string) {
    const res = await fetch('/api/proxy/cart/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add', dish_id: dishId, quantity: 1 }),
    });
    const data = await res.json();
    if (res.ok) {
      setCart(data.cart);
    } else {
      setSseBanner(data?.error?.message ?? 'Guardrail blocked adding dish.');
    }
  }

  async function handleOrderCreated(orderId: string) {
    const res = await fetch(`/api/proxy/orders/${orderId}`);
    if (res.ok) {
      const data = await res.json();
      setActiveOrder(data.order);
    }
  }

  function toggleEditAllergen(item: string) {
    setEditAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileSaving(true);
    setProfileError(null);
    try {
      const res = await fetch('/api/proxy/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          diet: editDiet,
          allergens: editAllergens,
          city: editCity,
          budgetInr: editBudget ? Number(editBudget) : null,
          deliveryAddress: editAddress.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setProfileError(data?.error?.message ?? 'Failed to save profile.');
        return;
      }
      setUser(data.profile);
      setEditAllergens(data.profile.allergens ?? []);
      setEditAddress(data.profile.deliveryAddress ?? '');
      setShowProfileModal(false);
      await refreshCartAndOrders();
    } catch {
      setProfileError('Network error while saving profile.');
    } finally {
      setProfileSaving(false);
    }
  }

  function submitChat(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || status === 'streaming' || status === 'submitted') return;
    setInput('');
    void sendTrackedMessage(trimmed);
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-stone-500">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    return <AuthGate onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Navigation */}
      <header className="bg-white border-b border-stone-200 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-orange-600 text-white flex items-center justify-center">
              <UtensilsCrossed className="w-4 h-4" />
            </div>
            <div>
              <div className="font-bold text-sm text-stone-900 leading-tight">Twiggy Genie</div>
              <div className="text-[11px] text-stone-500">MCP-Native AI Food Concierge</div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap justify-end">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              {user.diet.toUpperCase()} · {user.city}
              {user.allergens.length > 0 ? ` · No ${user.allergens.join(', ')}` : ''}
              {user.budgetInr ? ` · ≤₹${user.budgetInr}` : ''}
            </span>

            <button
              type="button"
              onClick={() => setShowProfileModal(true)}
              className="p-2 rounded-lg border border-stone-200 hover:bg-stone-50 text-stone-600"
              title="Edit dietary & budget profile"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-200 hover:bg-stone-50 text-xs text-stone-700"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-4 grid lg:grid-cols-[1fr_360px] gap-4">
        {/* Chat Column */}
        <section className="bg-white rounded-2xl border border-stone-200 shadow-xs flex flex-col h-[calc(100vh-5.5rem)]">
          <div className="px-4 py-3 border-b border-stone-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-stone-700">
              <Sparkles className="w-4 h-4 text-orange-600" />
              Connected to <code className="bg-stone-100 px-1.5 py-0.5 rounded">/mcp</code> (8 tools)
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-stone-400 hidden sm:inline">
                Hinglish &amp; Voice supported
              </span>
              <button
                type="button"
                onClick={() => void handleNewChat()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-stone-200 hover:bg-stone-50 text-[11px] font-medium text-stone-700"
                title="Start a fresh conversation"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" /> New Chat
              </button>
            </div>
          </div>

          {sseBanner && (
            <div className="mx-4 mt-3 px-3 py-2 rounded-xl bg-orange-50 border border-orange-200 text-xs text-orange-900 flex items-center justify-between">
              <span>{sseBanner}</span>
              <button
                type="button"
                onClick={() => setSseBanner(null)}
                className="text-orange-700 font-semibold ml-2"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Conversation Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.length === 0 && (
              <div className="max-w-lg mx-auto text-center py-10 space-y-4">
                <div className="text-base font-semibold text-stone-900">
                  Hi {user.name}! What are you craving in {user.city}?
                </div>
                <p className="text-xs text-stone-500">
                  I search restaurants, inspect menus, enforce your {user.diet} &amp; allergen rules, build your cart, and always preview before placing an order.
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void sendTrackedMessage(q)}
                      className="px-3 py-1.5 rounded-full bg-orange-50 hover:bg-orange-100 text-orange-800 text-xs font-medium border border-orange-200 transition"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-sm ${
                    m.role === 'user'
                      ? 'bg-orange-600 text-white'
                      : 'bg-stone-100 text-stone-900'
                  }`}
                >
                  {m.parts.map((part, i) => {
                    if (part.type === 'text') {
                      return (
                        <div key={i} className="whitespace-pre-wrap leading-relaxed">
                          {part.text}
                        </div>
                      );
                    }
                    return null;
                  })}

                  {m.role === 'assistant' && (
                    <ToolTracePanel
                      parts={m.parts as Array<{ type: string }>}
                      onQuickAddDish={handleQuickAddDish}
                      onAskMenu={(id, name) =>
                        void sendTrackedMessage(`Show me the menu for ${name} (${id})`)
                      }
                    />
                  )}
                </div>
              </div>
            ))}

            {error && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                {error.message}
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Input Bar */}
          <form
            onSubmit={submitChat}
            className="p-3 border-t border-stone-100 flex items-center gap-2"
          >
            <VoiceControls
              onTranscript={(txt) => setInput((prev) => (prev ? `${prev} ${txt}` : txt))}
              ttsEnabled={ttsEnabled}
              onToggleTts={() => setTtsEnabled((v) => !v)}
            />
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Genie in English or Hinglish (e.g. 'Make it two', 'Jain food under 350')..."
              className="flex-1 px-3.5 py-2 text-sm border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500"
            />
            <button
              type="submit"
              disabled={!input.trim() || status === 'streaming' || status === 'submitted'}
              className="px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              Send
            </button>
          </form>
        </section>

        {/* Live Cart + SSE Tracker Sidebar */}
        <CartAndTrackerSidebar
          cart={cart}
          activeOrder={activeOrder}
          onCartChanged={setCart}
          onOrderCreated={handleOrderCreated}
          onOrderUpdated={setActiveOrder}
          onSseStatusMessage={(msg) => setSseBanner(msg)}
        />
      </main>

      {/* Profile Editor Modal */}
      {showProfileModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleSaveProfile}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="font-semibold text-base text-stone-900">Profile &amp; Guardrails</h3>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Diet</label>
              <select
                value={editDiet}
                onChange={(e) => setEditDiet(e.target.value as UserProfile['diet'])}
                className="w-full px-3 py-2 text-sm border border-stone-200 rounded-lg"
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
                value={editCity}
                onChange={(e) => setEditCity(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-200 rounded-lg"
              >
                {['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Default Budget (₹ INR)
              </label>
              <input
                type="number"
                value={editBudget}
                onChange={(e) => setEditBudget(e.target.value)}
                placeholder="No limit"
                className="w-full px-3 py-2 text-sm border border-stone-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Delivery Address
              </label>
              <input
                type="text"
                value={editAddress}
                onChange={(e) => setEditAddress(e.target.value)}
                placeholder="e.g. 42 Indiranagar 100ft Rd, Bengaluru"
                maxLength={300}
                className="w-full px-3 py-2 text-sm border border-stone-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Allergens to Exclude
              </label>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGEN_OPTIONS.map((a) => (
                  <button
                    type="button"
                    key={a}
                    onClick={() => toggleEditAllergen(a)}
                    className={`px-2.5 py-1 rounded-full text-xs border transition ${
                      editAllergens.includes(a)
                        ? 'bg-red-50 border-red-300 text-red-700 font-medium'
                        : 'bg-stone-50 border-stone-200 text-stone-600'
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>
            {profileError && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">
                {profileError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="px-4 py-2 text-xs rounded-lg border border-stone-200 text-stone-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={profileSaving}
                className="px-4 py-2 text-xs rounded-lg bg-orange-600 text-white font-semibold disabled:opacity-50"
              >
                {profileSaving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
