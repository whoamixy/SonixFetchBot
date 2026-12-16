  if (outcome.kind === "album" && outcome.albumQueries?.length) {
    const wait = await sendMessage(
      ctx.chatId,
      `💿 Reading album <b>${escHtml(outcome.meta?.title ?? outcome.query ?? "Album")}</b>…`,
    );
    const queuedTracks: Track[] = [];
    const seenIds = new Set<number>();

    for (const q of outcome.albumQueries) {
      const { tracks: found } = await searchTracks(q, { limit: 4 }).catch(() => ({ tracks: [] as Track[], errors: [] as string[] }));
      const pick = found.find((t) => t.downloadable && !t.hidden && !seenIds.has(t.id));
      if (pick) {
        seenIds.add(pick.id);
        queuedTracks.push(pick);
      }
    }

    if (!queuedTracks.length) {
      await editMessage(
        ctx.chatId,
        wait.message_id,
        `<b>No licensed match found</b> for <b>${escHtml(outcome.meta?.title ?? outcome.query ?? "Album")}</b>. Try different keywords.`,
        [navRow()],
      );
      return true;
    }

    let started = 0;
    for (const tr of queuedTracks) {
      const res = await enqueueDownload({
        user: ctx.user,
        track: tr,
        quality: ctx.user.quality,
        source: "bot",
        chatId: ctx.chatId,
        statusMessageId: started === 0 ? wait.message_id : null,
      }).catch(() => ({ ok: false as const, code: "enqueue_failed", message: "Could not queue that download." }));
      if (res.ok) started++;
    }

    if (!started) {
      await editMessage(ctx.chatId, wait.message_id, "Could not queue album tracks right now.", [navRow()]);
      return true;
    }

    await editMessage(
      ctx.chatId,
      wait.message_id,
      `<b>Inbox delivery started</b>\n<b>${escHtml(outcome.meta?.title ?? queuedTracks[0].title)}</b> — ${escHtml(queuedTracks[0].artist)}\n${started} track${started === 1 ? "" : "s"} queued step by step`,
      [navRow()],
    ).catch(() => undefined);
    return true;
  }
