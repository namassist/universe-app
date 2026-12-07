# Timeline stages are data, never hardcoded gate times

Gates live in `timeline_stages` and are edited on the Timeline menu; code reads them through `modules/muster/stage-time.ts` and `modules/readiness/model.ts` and never writes a literal time. Operations moves gates between shifts and sites without a deploy. A stage may be retimed, switched, re-assigned or deleted only before the running muster passes it, so history is never rewritten.
