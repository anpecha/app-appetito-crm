'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ApiScope } from '@/lib/integration/scopes';

interface ApiKeyRecord {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

const READ_SCOPES: ApiScope[] = [
  'contacts:read',
  'conversations:read',
  'messages:read',
  'deals:read',
  'pipelines:read',
  'notes:read',
  'tasks:read',
];

const WRITE_SCOPES: ApiScope[] = [
  'contacts:write',
  'deals:write',
  'notes:write',
  'tasks:write',
];

const SEND_SCOPE: ApiScope = 'messages:send';

/** Chave de tradução do rótulo de cada escopo (settings.integrations.*). */
const SCOPE_LABEL_KEYS: Record<ApiScope, string> = {
  'contacts:read': 'scopeContactsRead',
  'contacts:write': 'scopeContactsWrite',
  'conversations:read': 'scopeConversationsRead',
  'messages:read': 'scopeMessagesRead',
  'messages:send': 'scopeMessagesSend',
  'deals:read': 'scopeDealsRead',
  'deals:write': 'scopeDealsWrite',
  'pipelines:read': 'scopePipelinesRead',
  'notes:read': 'scopeNotesRead',
  'notes:write': 'scopeNotesWrite',
  'tasks:read': 'scopeTasksRead',
  'tasks:write': 'scopeTasksWrite',
};

async function apiErrorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    return body?.error?.message ?? `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function IntegrationsPanel() {
  const t = useTranslations('settings.integrationsPanel');

  const [loading, setLoading] = useState(true);
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [origin, setOrigin] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  // Padrão sugerido: só leitura. Escrita e envio vêm desmarcados.
  const [selectedScopes, setSelectedScopes] = useState<ApiScope[]>([
    ...READ_SCOPES,
  ]);
  const [creating, setCreating] = useState(false);

  // Chave em texto puro: existe só neste estado, mostrada uma vez.
  const [plainKey, setPlainKey] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const [keyToRevoke, setKeyToRevoke] = useState<ApiKeyRecord | null>(null);
  const [revoking, setRevoking] = useState(false);

  const loadKeys = useCallback(async () => {
    try {
      const res = await fetch('/api/integration/api-keys');
      if (!res.ok) throw new Error(await apiErrorMessage(res));
      const body = await res.json();
      setKeys(Array.isArray(body.data) ? body.data : []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('loadFailed'));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    loadKeys();
  }, [loadKeys]);

  const mcpUrl = origin ? `${origin}/api/mcp` : '/api/mcp';
  const restUrl = origin ? `${origin}/api/v1` : '/api/v1';

  const copyText = async (text: string, marker: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(marker);
      setTimeout(() => setCopied((c) => (c === marker ? null : c)), 2000);
    } catch {
      toast.error(t('copyFailed'));
    }
  };

  const toggleScope = (scope: ApiScope, checked: boolean) => {
    setSelectedScopes((prev) =>
      checked ? [...prev, scope] : prev.filter((s) => s !== scope)
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) {
      toast.error(t('nameRequired'));
      return;
    }
    if (selectedScopes.length === 0) {
      toast.error(t('scopesRequired'));
      return;
    }

    setCreating(true);
    try {
      const res = await fetch('/api/integration/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, scopes: selectedScopes }),
      });
      if (!res.ok) throw new Error(await apiErrorMessage(res));
      const body = await res.json();
      setCreateOpen(false);
      setNewName('');
      setSelectedScopes([...READ_SCOPES]);
      // Única vez que a chave em texto puro aparece.
      setPlainKey(typeof body.api_key === 'string' ? body.api_key : null);
      await loadKeys();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('createFailed'));
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async () => {
    if (!keyToRevoke) return;
    setRevoking(true);
    try {
      const res = await fetch(
        `/api/integration/api-keys/${encodeURIComponent(keyToRevoke.id)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) throw new Error(await apiErrorMessage(res));
      toast.success(t('revoked'));
      setKeyToRevoke(null);
      await loadKeys();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('revokeFailed'));
    } finally {
      setRevoking(false);
    }
  };

  const scopeGroups = useMemo(
    () => [
      { title: t('scopesRead'), scopes: READ_SCOPES },
      { title: t('scopesWrite'), scopes: WRITE_SCOPES },
      { title: t('scopesSend'), scopes: [SEND_SCOPE] },
    ],
    [t]
  );

  const renderScopeCheckbox = (scope: ApiScope) => {
    const checked = selectedScopes.includes(scope);
    const isSend = scope === SEND_SCOPE;
    return (
      <label
        key={scope}
        className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 ${
          isSend
            ? 'border-amber-500/40 bg-amber-500/5'
            : 'border-slate-700 bg-slate-800/50'
        }`}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => toggleScope(scope, e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
        />
        <span className="min-w-0">
          <span className="block text-sm text-slate-200">
            {t(SCOPE_LABEL_KEYS[scope])}
          </span>
          <span className="block font-mono text-xs text-slate-500">
            {scope}
          </span>
          {isSend && (
            <span className="mt-1 flex items-start gap-1.5 text-xs text-amber-400">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {t('scopeMessagesSendWarning')}
            </span>
          )}
        </span>
      </label>
    );
  };

  const renderUrlRow = (label: string, url: string, marker: string) => (
    <div className="flex flex-col gap-1.5">
      <Label className="text-slate-300">{label}</Label>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-mono text-xs text-slate-200 sm:text-sm">
          {url}
        </code>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => copyText(url, marker)}
          className="shrink-0 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          {copied === marker ? (
            <Check className="h-4 w-4 text-emerald-400" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
          {t('copy')}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <Card className="border-slate-800 bg-slate-900">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-white">
            <KeyRound className="h-5 w-5 text-primary" />
            {t('title')}
          </CardTitle>
          <CardDescription className="text-slate-400">
            {t('description')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {renderUrlRow(t('mcpUrl'), mcpUrl, 'mcp')}
          {renderUrlRow(t('restUrl'), restUrl, 'rest')}
          <p className="text-xs text-slate-500">{t('connectHint')}</p>
        </CardContent>
      </Card>

      <Card className="border-slate-800 bg-slate-900">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-white">{t('keysTitle')}</CardTitle>
            <CardDescription className="text-slate-400">
              {t('keysDescription')}
            </CardDescription>
          </div>
          <Button
            onClick={() => setCreateOpen(true)}
            className="bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            {t('createKey')}
          </Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center gap-2 py-6 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('loadingKeys')}
            </div>
          ) : keys.length === 0 ? (
            <p className="py-6 text-sm text-slate-400">{t('noKeys')}</p>
          ) : (
            <ul className="space-y-3">
              {keys.map((key) => {
                const revoked = !!key.revoked_at;
                const expired =
                  !!key.expires_at && new Date(key.expires_at) < new Date();
                return (
                  <li
                    key={key.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-white">{key.name}</span>
                      <code className="font-mono text-xs text-slate-500">
                        {key.key_prefix}…
                      </code>
                      {revoked ? (
                        <Badge variant="destructive">{t('statusRevoked')}</Badge>
                      ) : expired ? (
                        <Badge variant="secondary">{t('statusExpired')}</Badge>
                      ) : (
                        <Badge
                          variant="secondary"
                          className="bg-emerald-500/15 text-emerald-400"
                        >
                          {t('statusActive')}
                        </Badge>
                      )}
                      {!revoked && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setKeyToRevoke(key)}
                          className="ml-auto text-red-400 hover:bg-red-500/10 hover:text-red-300"
                        >
                          <Trash2 className="h-4 w-4" />
                          {t('revoke')}
                        </Button>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {key.scopes.map((scope) => (
                        <Badge
                          key={scope}
                          variant="outline"
                          className="border-slate-700 font-mono text-[11px] text-slate-400"
                        >
                          {scope}
                        </Badge>
                      ))}
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-500 sm:grid-cols-4">
                      <div>
                        <dt>{t('createdAt')}</dt>
                        <dd className="text-slate-300">
                          {formatDate(key.created_at) ?? '—'}
                        </dd>
                      </div>
                      <div>
                        <dt>{t('lastUsedAt')}</dt>
                        <dd className="text-slate-300">
                          {formatDate(key.last_used_at) ?? t('never')}
                        </dd>
                      </div>
                      <div>
                        <dt>{t('expiresAt')}</dt>
                        <dd className="text-slate-300">
                          {formatDate(key.expires_at) ?? t('noExpiry')}
                        </dd>
                      </div>
                      {revoked && (
                        <div>
                          <dt>{t('revokedAt')}</dt>
                          <dd className="text-slate-300">
                            {formatDate(key.revoked_at) ?? '—'}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Criar chave */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto border-slate-800 bg-slate-900 text-slate-200 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-white">{t('createKey')}</DialogTitle>
            <DialogDescription className="text-slate-400">
              {t('createKeyDescription')}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="api-key-name" className="text-slate-300">
                {t('keyName')}
              </Label>
              <Input
                id="api-key-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t('keyNamePlaceholder')}
                maxLength={120}
                required
                className="border-slate-700 bg-slate-800 text-white placeholder:text-slate-500 focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            {scopeGroups.map((group) => (
              <fieldset key={group.title} className="space-y-2">
                <legend className="mb-2 text-sm font-medium text-slate-300">
                  {group.title}
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {group.scopes.map(renderScopeCheckbox)}
                </div>
              </fieldset>
            ))}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                className="border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                {t('cancel')}
              </Button>
              <Button
                type="submit"
                disabled={creating || selectedScopes.length === 0}
                className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {creating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <KeyRound className="h-4 w-4" />
                )}
                {t('createKey')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Chave em texto puro, uma única vez */}
      <Dialog
        open={plainKey !== null}
        onOpenChange={(open) => {
          if (!open) setPlainKey(null);
        }}
      >
        <DialogContent className="border-slate-800 bg-slate-900 text-slate-200 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-white">{t('keyCreated')}</DialogTitle>
            <DialogDescription className="text-slate-400">
              {t('keyShownOnce')}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-mono text-xs text-emerald-300 sm:text-sm">
              {plainKey}
            </code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => plainKey && copyText(plainKey, 'plain-key')}
              className="shrink-0 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              {copied === 'plain-key' ? (
                <Check className="h-4 w-4 text-emerald-400" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              {t('copy')}
            </Button>
          </div>
          <p className="flex items-start gap-1.5 text-xs text-amber-400">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {t('keyShownOnceWarning')}
          </p>
          <DialogFooter>
            <Button
              type="button"
              onClick={() => setPlainKey(null)}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {t('done')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmar revogação */}
      <Dialog
        open={keyToRevoke !== null}
        onOpenChange={(open) => {
          if (!open) setKeyToRevoke(null);
        }}
      >
        <DialogContent className="border-slate-800 bg-slate-900 text-slate-200 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-white">{t('revokeTitle')}</DialogTitle>
            <DialogDescription className="text-slate-400">
              {t('revokeDescription', { name: keyToRevoke?.name ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setKeyToRevoke(null)}
              className="border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              {t('cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleRevoke}
              disabled={revoking}
              className="bg-red-600 text-white hover:bg-red-500 disabled:opacity-50"
            >
              {revoking && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('revoke')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
