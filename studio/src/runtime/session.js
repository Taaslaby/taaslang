// One active ticket for a console run, module preparation, story or game.
// The ticket owns its controller, frame timer and in-flight guard. No DOM,
// Blockly, worker messages or HTTP paths cross this boundary.
export function createRunSession({ runtime, input, stage, output, status, t, clock = globalThis }) {
  let active;

  function finish(mode = 'idle') {
    const previous = active;
    active = undefined;
    if (previous?.timer != null) clock.clearInterval(previous.timer);
    previous?.controller.abort();
    input.enable(false);
    status(mode);
    return previous;
  }

  function stop() {
    const previous = finish();
    if (!previous) return;
    if (previous.story) stage.story.stop();
    if (runtime.cancel) runtime.cancel();
    else if (previous.story) runtime.request('storyStop').catch(() => {});
    else if (previous.game) runtime.request('stop').catch(() => {});
  }

  function fail(message) {
    const previous = finish('error');
    if (previous?.story) stage.story.stop();
    if (previous?.timer != null) runtime.request('stop').catch(() => {});
    output.error(message);
  }

  function print(data) {
    if (data.output?.length) output.append(data.output);
    if (data.error_output?.length) output.append(data.error_output, true);
  }

  function play(ticket) {
    const { signal } = ticket.controller;
    let lastTick = clock.performance.now();
    let pending = false;
    input.enable(true);
    status('running', true);
    stage.focus();

    ticket.timer = clock.setInterval(async () => {
      if (ticket !== active || pending) return;
      pending = true;
      const now = clock.performance.now();
      const dt = Math.min(0.1, Math.max(0.016, (now - lastTick) / 1000));
      lastTick = now;
      try {
        const id = input.takeClick?.();
        const point = input.pointer?.() ?? '';
        const payload = input.mask() + ' ' + dt.toFixed(4) + (id == null ? '' : ' ' + id) + (point ? ' ' + point : '');
        const frame = await runtime.request('step', payload, signal);
        if (ticket !== active) return;
        print(frame);
        if (!frame.ok) return fail(frame.error || t('stepError'));
        stage.frame(frame);
      } catch (error) {
        if (ticket === active) fail(t('stepError') + ': ' + error);
      } finally {
        pending = false;
      }
    }, 40);
  }

  // A page is input-driven. No interval, interpreter, or second worker.
  // Both the run and its individual buttons are single-use identities.
  function showPage(ticket, page) {
    if (page.done) {
      stage.story.present(page);
      finish();
      return;
    }
    status('running', true);
    let consumed = false;
    stage.story.present(page, async action => {
      if (ticket !== active || consumed) return;
      consumed = true;
      try {
        const next = await runtime.request('storyNext', page.turn + ' ' + action, ticket.controller.signal);
        if (ticket !== active) return;
        print(next);
        if (!next.ok) return fail(next.error || t('stepError'));
        showPage(ticket, next);
      } catch (error) {
        if (ticket === active) fail(t('runtimeError') + ': ' + error);
      }
    });
  }

  async function run({ code, usesGame, usesStory }, prepare) {
    stop();
    output.clear();
    if (!code.trim()) return output.error(t('emptyWorkspaceErr'));

    if (usesStory && usesGame) return output.error(t('storyMixed'));
    if (!usesStory) stage.leaveStory?.();
    const ticket = { game: usesGame, story: usesStory, controller: new AbortController() };
    const { signal } = ticket.controller;
    active = ticket;
    // A Worker can be stopped even before module installation or Start
    // returns. HTTP Stop is available only after Start acknowledges a loop.
    status('running', !!runtime.cancel);
    if (prepare) {
      try {
        await prepare(signal);
      } catch (error) {
        if (ticket === active) fail(error.message);
        return;
      }
      if (ticket !== active) return;
    }

    try {
      const op = usesStory ? 'storyStart' : usesGame ? 'start' : 'run';
      const result = await runtime.request(op, code, signal);
      if (ticket !== active) return;
      print(result);
      if (!result.ok) return fail(result.error || t('startError'));
      if (usesStory) return showPage(ticket, result);
      if (usesGame) {
        stage.frame(result);
        if (result.has_loop) return play(ticket);
      } else {
        if (!result.output?.length && !result.error_output?.length) {
          output.append([t('doneNoOutput')]);
        }
        output.show();
      }
      finish();
    } catch (error) {
      if (ticket === active) fail(t('runtimeError') + ': ' + error);
    }
  }

  return { run, stop, busy: () => !!active, playing: () => active?.timer != null };
}
