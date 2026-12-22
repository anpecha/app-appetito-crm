'use client';

import { useState } from 'react';
import { MessageTemplate } from '@/types';
import type { VariableMapping } from '@/lib/broadcasts/variables';

export type { VariableMapping };
export { resolveVariables } from '@/lib/broadcasts/variables';

export type CustomFieldOperator = 'is' | 'is_not' | 'contains';

export interface CustomFieldFilter {
  fieldId: string;
  operator: CustomFieldOperator;
  value: string;
}

export interface AudienceConfig {
  type: 'all' | 'tags' | 'custom_field' | 'csv';
  tagIds?: string[];
  customField?: CustomFieldFilter;
  csvContacts?: { phone: string; name?: string }[];
  excludeTagIds?: string[];
}

interface BroadcastPayload {
  name: string;
  template: MessageTemplate;
  audience: AudienceConfig;
  variables: Record<string, VariableMapping>;
  mode?: 'send' | 'draft' | 'schedule';
  scheduledAt?: string | null;
  existingId?: string;
}

/**
 * BUG-017/018: sending is server-side now. The wizard posts the
 * campaign to /api/broadcasts, which resolves the audience, queues
 * recipients, charges quota once and keeps sending via after()/cron
 * even if this tab closes. Progress here only covers queueing; the
 * detail page shows live recipient status.
 */
export function useBroadcastSending() {
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);

  async function createAndSendBroadcast(payload: BroadcastPayload): Promise<string> {
    setIsProcessing(true);
    setProgress(20);
    try {
      const res = await fetch('/api/broadcasts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: payload.name,
          template_name: payload.template.name,
          template_language: payload.template.language ?? 'en_US',
          audience: payload.audience,
          variables: payload.variables,
          mode: payload.mode ?? 'send',
          scheduled_at: payload.scheduledAt ?? null,
          existing_id: payload.existingId,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || `Broadcast failed (HTTP ${res.status})`);
      }
      setProgress(100);
      return data.id as string;
    } finally {
      setIsProcessing(false);
    }
  }

  return { createAndSendBroadcast, isProcessing, progress };
}
