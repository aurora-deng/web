/* Active candidates only. Preserve communication history for polling and deduplication. */
function rejectedCandidate(job,profile) {
  const assessment=job.assessment;
  if(!assessment)return false;
  if(assessment.status==='excluded'||assessment.status==='rejected'||assessment.reject?.length)return true;
  const minimum=Number(profile?.minOverallScore)||0;
  return job.complete===true&&Number.isFinite(assessment.score)&&assessment.score<minimum;
}
function pruneRejectedCandidates(data) {
  const token=data.runner?.token||'manual',previous=data.candidateFilterExclusions;
  const rejected=new Set(previous?.token===token?previous.keys:[]),removed=[];
  data.jobs=data.jobs.filter(job=>{
    const failed=rejectedCandidate(job,data.profile);
    const history=!!(job.attemptedAt||job.contactedAt||job.submittedAt||job.greetingStatus==='triggered'||['contacted','submitted','existing','pending','uncertain'].includes(job.status));
    if(history){job.candidateFiltered=failed;return true;}
    if(!failed)return true;
    removed.push(job.key);rejected.add(job.key);return false;
  });
  data.candidateFilterExclusions={token,keys:[...rejected].filter(Boolean).slice(-20000)};
  if(removed.length){queueRemoveAll(data,removed);if(data.uiState?.openedJobKeys)data.uiState.openedJobKeys=data.uiState.openedJobKeys.filter(key=>!removed.includes(key));}
  return removed.length;
}
