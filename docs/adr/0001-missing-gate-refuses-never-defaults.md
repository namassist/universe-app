# A missing gate refuses, it never defaults

When a gate the board depends on (`finger-in`, `ftw-deadline`) is absent from the timeline, no board is built and the Pengawas is notified; tickets print nothing, though the tap is still recorded. We refuse rather than substitute a default time because a guessed deadline silently judges every operator against the wrong cutoff.
