"""Write the Maestro JUnit report as a table to the job summary. Usage: summary.py TITLE REPORT."""
import os
import sys
import xml.etree.ElementTree as ET

title, report = sys.argv[1], sys.argv[2]
lines = [f"### {title}", ""]
if not os.path.exists(report):
    lines.append("No Maestro report: the flows did not run. See the job log.")
else:
    lines += ["| Flow | Result | Time |", "| --- | --- | --- |"]
    for case in ET.parse(report).getroot().iter("testcase"):
        failure = case.find("failure")
        if failure is None:
            failure = case.find("error")
        if failure is not None:
            message = (failure.get("message") or failure.text or "failed").strip().splitlines()[0][:150]
            result = f"❌ {message.replace('|', '/')}"
        else:
            result = "✅ passed"
        lines.append(f"| {case.get('name')} | {result} | {float(case.get('time') or 0):.0f}s |")
    lines += ["", "Screenshots, video, logs and the brand's order email are in this run's artifacts."]
with open(os.environ.get("GITHUB_STEP_SUMMARY", os.devnull), "a", encoding="utf-8") as summary:
    summary.write("\n".join(lines) + "\n")
print("\n".join(lines))
