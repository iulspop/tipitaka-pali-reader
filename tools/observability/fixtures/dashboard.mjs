// No live bindings, network requests or persistent cache in the sample view.
import { normalize } from "../contracts/events.mjs";
import { analytics } from "../queries/basin.mjs";
import { fixtures } from "./synthetic.mjs";

// Keep the map and the overview tied to the same synthetic session count.
function sampleRows(end) {
  const rows = [...fixtures(10, end + 5400000)];
  const key = (n) => n.toString(16).padStart(32, "0");
  for (const [name, count, deadline] of [
    ["reader.start", 128, 5000],
    ["document.open", 175, 2000],
    ["search.execute", 63, 2000],
    ["feedback.send", 10, 30000],
  ]) {
    for (let i = 0; i < count; i++) {
      const index = rows.length;
      const interaction_id = key(index + 10000);
      const duration_ms = i % 61 === 60 ? deadline + 100 : 400;
      for (const phase of ["start", "finish"]) {
        const original = rows[phase === "start" ? 0 : 1];
        const at = end - 1800000 + i + (phase === "finish" ? duration_ms : 0);
        const {
          requested_voice,
          delivered_voice,
          entry_point,
          cache_layer,
          ...common
        } = original;
        rows.push({
          ...common,
          phase,
          name,
          interaction_id,
          trace_id: interaction_id,
          span_id: interaction_id.slice(-16),
          event_id: key(rows.length + 20000),
          received_at_ms: at,
          occurred_at_ms: at,
          ...(phase === "finish" ? { duration_ms } : {}),
          session_id: key(1 + (i % 128)),
        });
      }
    }
  }
  for (let i = 0; i < 500; i++) {
    const start = rows[2 * i];
    start.session_id = rows[2 * i + 1].session_id = key(1 + (i % 128));
    if (i % 5 !== 0)
      rows.push({
        ...start,
        name: "narration.window",
        phase: "point",
        event_id: key(40000 + i),
        intended_ms: 60000,
        stalled_ms: i % 13 ? 0 : 1800,
      });
  }
  // The 100 slow starts share ten jobs. Keep reader links on admission and
  // delivery only. Settlements belong to the job even when many readers wait.
  const emit = (name, at, fields) => {
    const id = key(50000 + rows.length);
    rows.push(
      normalize(
        {
          schema_version: 1,
          phase: "point",
          name,
          event_id: id,
          trace_id: id,
          interaction_id: id,
          span_id: id.slice(-16),
          occurred_at_ms: at,
          outcome: "success",
          ...fields,
        },
        "audio",
        { STAGE: "test", RELEASE: "fixture-a" },
        at,
      ),
    );
  };
  for (let i = 0; i < 500; i++) {
    const start = rows[i * 2];
    const at = start.occurred_at_ms;
    const link = {
      linked_trace_id: start.trace_id,
      linked_span_id: start.span_id,
    };
    if (i % 5 === 0) {
      const job = Math.floor(i / 50);
      const job_ref = key(60000 + job);
      emit("audio.admit", at + 10, { ...link, job_ref, state: "queued" });
      if (i % 50 === 0) {
        const retry = job < 2;
        if (retry) {
          emit("generation.attempt", at + 1000, {
            job_ref,
            outcome: "failure",
            error_code: "provider",
          });
          emit("generation.settled", at + 1001, {
            job_ref,
            outcome: "failure",
            charge_state: "rejected",
            retry_count: 0,
          });
        }
        emit("generation.attempt", at + 12000, { job_ref, script: "kannada" });
        emit("generation.settled", at + 12001, {
          job_ref,
          charge_state: job === 9 ? "unmeasured" : "reported",
          retry_count: Number(retry),
        });
        emit("audio.publish", at + 14000, {
          job_ref,
          codec: "pcm",
          artifact_state: "published",
        });
        emit("audio.encode", at + 16000, {
          job_ref,
          codec: "opus",
          artifact_state: "published",
        });
      }
    }
    emit("audio.deliver", at + (i % 5 ? 800 : 17000), {
      ...link,
      cache_layer: i % 5 ? "hit" : "r2",
      status_class: "2xx",
    });
  }
  return rows;
}

export async function sampleDashboard(
  request,
  now = Date.now(),
  role = "owner",
) {
  const end = Math.floor(now / 300000) * 300000;
  const state = {
    async get(key) {
      return key === "health"
        ? Response.json({
            checked: end,
            visible: end - 60000,
            due: 1,
            skipped: 0,
            missing: 0,
            visibleByTen: 1,
          })
        : null;
    },
    async put() {},
  };
  const response = await analytics(
    request,
    { STAGE: "synthetic", QUERY: "1", STATE: state },
    role,
    now,
    async (_, from, to, mode, trace, jobs = []) => ({
      rows: sampleRows(end).filter(
        (row) =>
          row.received_at_ms >= from &&
          row.received_at_ms < to &&
          (mode !== "trace" ||
            row.trace_id === trace ||
            row.linked_trace_id === trace ||
            (!row.linked_trace_id && jobs.includes(row.job_ref))),
      ),
      bytes: 0,
    }),
  );
  if (!response.ok || !new URL(request.url).pathname.endsWith("/query"))
    return response;
  const report = await response.json();
  if (report.usage?.sessions === 128) {
    const sample = [
      ["MN 10", "Foundations of Mindfulness",0,102,58],
      ["DN 22", "The Great Discourse on Mindfulness",0,50,32],
      ["MN 118","Mindfulness of Breathing",0,66,24],
      ["SN 1.1","Crossing the Flood",0,26,12],
      ["SN 56.11","Setting the Wheel in Motion",0,37,30],
      ["AN 3.65","The Kālāmas",0,29,0],
      ["Dhp 1","Pairs",0,44,42],
      ["Dhp 2","Heedfulness",0,17,21],
      ["Vin 1","Great Division",1,28,5],
      ["Vin 2","Lesser Division",1,15,3],
      ["Vin 3","Appendix",1,7,2],
      ["Dhs","Enumeration of Phenomena",2,24,3],
      ["Vbh","Book of Analysis",2,11,2],
      ["Chants","Daily Chanting",6,12,106],
      ["Vism","Path of Purification",3,46,8],
      ["Vism-ṭ","Subcommentary on the Path of Purification",4,26,5],
      ["Sadd","Saddanīti",5,19,7],
      ["IIT","IIT Chanting Guide",6,0,15],
    ];
    report.documents = {partial:false,items:sample.map(([code,title,group,r,l])=>({
      key:code,code,title,group,reading:r*60000,listening:l*60000,
    }))};
    report.geography = {
      active: 128,
      suppressed: 0,
      countries: Object.entries({
        IN: 34,
        TH: 25,
        LK: 20,
        US: 16,
        MM: 13,
        GB: 9,
        CA: 6,
        AU: 5,
      }).map(([code, active]) => ({ code, active })),
    };
  }
  if (role==="owner") {
    const example = {code:"MN 10",title:"Foundations of Mindfulness"};
    for (const row of report.rows ?? []) {
      if (row.origin==="reader" && ["narration.start","narration.window","document.open","reader.active"].includes(row.name))
        row.document=example;
    }
    if (["narration.start","document.open"].includes(report.journey))
      for (const row of report.examples ?? []) row.document=example;
  }
  return Response.json(report);
}
