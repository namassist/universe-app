# Machine clocks are local wall time

Fingerprint machines report local wall time, so `parseHexToTime` builds local components; reading them as UTC was a real bug that shifted taps across the gate. Tests use real-clock fixtures, not the code's own construction, which would repeat the same mistake.
