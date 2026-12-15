/** Shown the instant a link is clicked, while the next page renders on the server. */
export default function Loading() {
  return (
    <div className="pg-loading" role="status" aria-label="Loading">
      <i style={{ width: "38%", height: 34 }} />
      <i style={{ width: "62%" }} />
      <div className="pg-loading-row"><i /><i /><i /></div>
      <i style={{ width: "100%", height: 220, borderRadius: 16 }} />
    </div>
  );
}
