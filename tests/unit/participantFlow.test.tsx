import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { copy } from '../../src/features/pisga/content';
import { getActivityService } from '../../src/features/pisga/services';
import type { MockActivityService } from '../../src/features/pisga/services/mock/MockActivityService';
import { ParticipantApp } from '../../src/features/pisga/participant/ParticipantApp';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/join/:code" element={<ParticipantApp />} />
        <Route path="/join/:code/my-card" element={<ParticipantApp />} />
      </Routes>
    </MemoryRouter>,
  );
}

const WAIT = { timeout: 5000 };

describe('participant flow (Mock adapter)', () => {
  it('shows the closed screen for an unknown code', async () => {
    renderAt('/join/UNKNOWN1');
    expect(await screen.findByText(copy.closed.title, undefined, WAIT)).toBeTruthy();
  });

  it('joins, validates the card, saves it and resumes after a reload', async () => {
    const service = getActivityService() as MockActivityService;
    expect(service.mode).toBe('mock');
    await service.adminLogin('');
    const created = await service.createSession('LinkedIn 2035');
    const code = created.session.code;
    const user = userEvent.setup();

    const first = renderAt(`/join/${code.toLowerCase()}`);
    const nameInput = await screen.findByLabelText(copy.join.label, undefined, WAIT);

    // an empty name is refused with a message tied to the field
    await user.click(screen.getByRole('button', { name: copy.join.button }));
    expect(screen.getByRole('alert').textContent).toContain(copy.join.error);
    expect(nameInput.getAttribute('aria-invalid')).toBe('true');

    await user.type(nameInput, 'דנה');
    await user.click(screen.getByRole('button', { name: copy.join.button }));
    const firstQuestion = await screen.findByLabelText(new RegExp(copy.card.questions[0].title), undefined, WAIT);

    // submitting an incomplete card marks the missing answers and sends nothing
    await user.type(firstQuestion, 'תשובה ראשונה');
    await user.click(screen.getByRole('button', { name: copy.card.submit }));
    expect(screen.getAllByText(copy.card.fieldMissing)).toHaveLength(3);
    expect((await service.getAdminSession(created.session.id)).counts.submitted).toBe(0);

    // the draft survives a reload
    first.unmount();
    renderAt(`/join/${code}`);
    const restored = (await screen.findByLabelText(
      new RegExp(copy.card.questions[0].title),
      undefined,
      WAIT,
    )) as HTMLTextAreaElement;
    expect(restored.value).toBe('תשובה ראשונה');

    for (let i = 1; i < 4; i += 1) {
      await user.type(screen.getByLabelText(new RegExp(copy.card.questions[i].title.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))), `תשובה ${i + 1}`);
    }
    await user.click(screen.getByRole('button', { name: copy.card.submit }));
    expect(await screen.findByText(copy.waiting.title, undefined, WAIT)).toBeTruthy();
    expect((await service.getAdminSession(created.session.id)).counts.submitted).toBe(1);

    // the saved card opens read-only: no text boxes any more
    await user.click(screen.getByRole('button', { name: copy.waiting.openCard }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.getByText('תשובה ראשונה')).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
