// One active ticket for a console run, module preparation, story or game.
// The ticket owns its controller, frame timer and in-flight guard. No DOM,
// Blockly, worker messages or HTTP paths cross this boundary.
export function createRunSession({ runtime, input, stage, output, status, t, debugView, mediaAudio, clock = globalThis }) {
  let active;

  function finish(mode = 'idle') {
    const previous = active;
    active = undefined;
    if (previous?.timer != null) clock.clearInterval(previous.timer);
    previous?.controller.abort();
    if (previous?.program) debugView?.clear();
    mediaAudio?.stop();
    input.enable(false);
    status(mode);
    return previous;
  }

  function stop() {
    const previous = finish();
    stage.silence?.();
    if (!previous) return;
    if (previous.story) stage.story.stop();
    if (runtime.cancel) runtime.cancel();
    else if (previous.story) runtime.request('storyStop').catch(() => {});
    else if (previous.game) runtime.request('stop').catch(() => {});
  }

  function fail(message) {
    const previous = finish('error');
    stage.silence?.();
    if (previous?.story) stage.story.stop();
    if (previous?.timer != null) runtime.request('stop').catch(() => {});
    output.error(message);
  }

  function print(data) {
    if (data.output?.length) output.append(data.output);
    if (data.error_output?.length) output.append(data.error_output, true);
  }

  // A debug launch uses exactly the same transport and game as normal Run.
  // Frame 0 is the completed setup. A manual step always consumes 40 ms of
  // simulated time, independent of the time the learner spent at the panel.
  function play(ticket, initial) {
    const { signal } = ticket.controller;
    const debug = !!ticket.program;
    let lastTick = clock.performance.now();
    let pending = false, paused = debug, index = 0, snapshot = initial;
    input.enable(true);
    status('running', true);
    stage.focus();

    function describe() {
      if (debug && active === ticket) {
        debugView?.draw({ frame: snapshot, index, pending, paused, canStep: initial.has_loop });
      }
    }

    async function tick(manual = false) {
      if (ticket !== active || pending || paused !== manual || !initial.has_loop) return;
      pending = true;
      if (manual) describe();
      const now = clock.performance.now();
      const dt = manual ? 0.04 : Math.min(0.1, Math.max(0.016, (now - lastTick) / 1000));
      lastTick = now;
      try {
        const id = input.takeClick?.();
        const point = input.pointer?.() ?? '';
        const payload = input.mask() + ' ' + dt.toFixed(4) + (id == null ? '' : ' ' + id) + (point ? ' ' + point : '');
        const frame = await runtime.request('step', payload, signal);
        if (ticket !== active) return;
        print(frame);
        if (!frame.ok) return fail(frame.error || t('stepError'));
        // A Pause may coincide with the final in-flight frame. It is
        // displayed once, silently, and no new step is sent until requested.
        stage.frame(frame, paused && !manual);
        if (debug) {
          index++;
          snapshot = frame;
        }
      } catch (error) {
        if (ticket === active) fail(t('stepError') + ': ' + error);
      } finally {
        pending = false;
        describe();
      }
    }

    if (debug) {
      debugView?.begin(ticket.program);
      ticket.toggle = () => {
        if (active !== ticket || !initial.has_loop || (paused && pending)) return;
        paused = !paused;
        lastTick = clock.performance.now();
        input.enable(false); // never carry keys/clicks across the pause boundary
        input.enable(true);
        if (paused) { mediaAudio?.stop(); stage.pauseSounds?.(); }
        else stage.resumeSounds?.();
        describe();
      };
      ticket.single = () => tick(true);
      describe();
    }
    if (initial.has_loop) ticket.timer = clock.setInterval(() => tick(), 40);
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
        stage.tones?.(next);
        showPage(ticket, next);
      } catch (error) {
        if (ticket === active) fail(t('runtimeError') + ': ' + error);
      }
    });
  }

  async function run(program, prepare, debug = false) {
    const { code, usesGame, usesStory } = program;
    stop();
    output.clear();
    if (!code.trim()) return output.error(t('emptyWorkspaceErr'));

    if (debug && (!usesGame || usesStory)) return output.error(t('debugGameOnly'));
    if (usesGame && code.includes('wav_')) mediaAudio?.unlock();
    if (usesStory && usesGame) return output.error(t('storyMixed'));
    if (!usesStory) stage.leaveStory?.();
    const ticket = { game: usesGame, story: usesStory, controller: new AbortController(),
      program: debug ? program : undefined };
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
      const op = debug ? 'debugStart' : usesStory ? 'storyStart' : usesGame ? 'start' : 'run';
      const result = await runtime.request(op, code, signal);
      if (ticket !== active) return;
      print(result);
      if (!result.ok) return fail(result.error || t('startError'));
      if (!usesGame) stage.tones?.(result);
      if (usesStory) return showPage(ticket, result);
      if (usesGame) {
        // A debugging session starts at frame zero. Audition its one-shot
        // effects, but hold repeating music until the learner presses Resume.
        if (debug && result.has_loop) stage.pauseSounds?.();
        stage.frame(result);
        if (result.has_loop || debug) return play(ticket, result);
      } else {
        if (!result.output?.length && !result.error_output?.length) {
          output.append([t('doneNoOutput')]);
        }
        output.show();
      }
      finish();
      // The program is over but its looping music is not: Stop must still end it.
      if (stage.looping?.()) status('idle', true);
    } catch (error) {
      if (ticket === active) fail(t('runtimeError') + ': ' + error);
    }
  }

  return {
    run, stop, busy: () => !!active, playing: () => active?.timer != null || !!active?.program,
    debugSource: () => active?.program, toggle: () => active?.toggle?.(), step: () => active?.single?.(),
  };
}
