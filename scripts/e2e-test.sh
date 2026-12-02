#!/bin/zsh
# End-to-end API flow test: inward -> VoC -> allocation -> PDT -> work -> FQI -> payment -> handover
set -e
cd /Users/milind/Projects/RE-test-flow
export WORKSHOP_DB=/tmp/e2e-test.db
rm -f /tmp/e2e-test.db /tmp/e2e-test.db-shm /tmp/e2e-test.db-wal 2>/dev/null || true
node --experimental-strip-types server/src/index.ts > /tmp/e2e-server.log 2>&1 &
SRV=$!
sleep 4
trap "kill $SRV 2>/dev/null" EXIT

B=localhost:4000/api
SEC='X-User-Id: usr_sg_110'
SC='X-User-Id: usr_sc_104'
FM='X-User-Id: usr_fm_102'
WS='X-User-Id: usr_ws_108'
FQ='X-User-Id: usr_fq_109'
WM='X-User-Id: usr_wm_101'
PM='X-User-Id: usr_pm_107'
TECH="X-User-Id: usr_tech_01"

jqget() { python3 -c "import json,sys;d=json.load(sys.stdin);print(eval(sys.argv[1]))" "$1"; }

echo "▸ 1. Lookup known vehicle (plate scan)"
PLATE=$(curl -s -H "$SEC" "$B/board" | python3 -c "import json,sys;d=json.load(sys.stdin)['data']['jobs'];print(d[0]['registrationNo'])")
echo "   scanning plate: $PLATE"
curl -s -H "$SEC" "$B/lookup?q=$PLATE" | python3 -c "
import json,sys
d=json.load(sys.stdin)['data']
print('   vehicle:', d['vehicle']['registrationNo'] if d['vehicle'] else None, '| model:', d['vehicle']['model'] if d['vehicle'] else None)
print('   unsold recs surfaced:', len(d['unsoldRecommendations']))
"

echo "▸ 2. Create inward"
RESP=$(curl -s -X POST -H "$SEC" -H 'Content-Type: application/json' \
  -d '{"registrationNo":"TN99ZZ7777","vin":"ME3TESTVIN0000001","jobType":"REPAIR","customerName":"Test Rider","customerPhone":"9876543210","model":"Himalayan 450","scanSource":"PLATE_SCAN"}' \
  "$B/inward")
JOB=$(echo "$RESP" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['job']['id'])")
echo "   job=$JOB stage=$(echo "$RESP" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['job']['stage'])")"
echo "   token=$(echo "$RESP" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['token'])")"

echo "▸ 3. Duplicate inward must be refused"
curl -s -X POST -H "$SEC" -H 'Content-Type: application/json' \
  -d '{"registrationNo":"TN99ZZ7777","jobType":"REPAIR"}' "$B/inward" \
  | python3 -c "import json,sys;d=json.load(sys.stdin);print('   refused:', not d['ok'], d.get('error',{}).get('code'))"

echo "▸ 4. SC captures VoC"
curl -s -X POST -H "$SC" -H 'Content-Type: application/json' \
  -d '{"complaints":["Brakes","Engine"]}' "$B/jobs/$JOB/voc" \
  | jqget "d['ok']"

echo "▸ 5. Walkaround with 4 photos"
curl -s -X POST -H "$SC" -H 'Content-Type: application/json' \
  -d '{"odometer":12400,"fuelLevel":60,"photos":[{"angle":"FRONT","dataUrl":"data:image/svg+xml;base64,PHN2Zy8+"},{"angle":"REAR","dataUrl":"data:image/svg+xml;base64,PHN2Zy8+"},{"angle":"LEFT","dataUrl":"data:image/svg+xml;base64,PHN2Zy8+"},{"angle":"RIGHT","dataUrl":"data:image/svg+xml;base64,PHN2Zy8+"}],"observations":[]}' \
  "$B/jobs/$JOB/walkaround" | jqget "len(d['data']['photos'])"

echo "▸ 6. Link job card (MSD)"
curl -s -X POST -H "$SC" -H 'Content-Type: application/json' -d '{}' "$B/jobs/$JOB/link-job-card" \
  | jqget "d['data']['stage']"

echo "▸ 7. Complete pre-wash if routed there"
STAGE=$(curl -s -H "$SC" "$B/jobs/$JOB" | jqget "d['data']['stage']")
echo "   stage=$STAGE"
if [ "$STAGE" = "PRE_WASH" ]; then
  curl -s -X POST -H "$WS" -H 'Content-Type: application/json' -d '{}' "$B/jobs/$JOB/command/startPreWash" > /dev/null
  curl -s -X POST -H "$WS" -H 'Content-Type: application/json' \
    -d '{"afterPhotoId":"photo-1"}' "$B/jobs/$JOB/command/completePreWash" \
    | jqget "d['data']['job']['stage']"
fi

echo "▸ 8. Run alloc-v1"
curl -s -X POST -H "$FM" -H 'Content-Type: application/json' -d '{}' "$B/jobs/$JOB/allocate" \
  | python3 -c "import json,sys;d=json.load(sys.stdin);dd=d['data']['decision'];print('   outcome:',dd['outcome'],'| tech:',dd['chosenTechnicianId'],'| reason:',dd['reasonText'][:70])"

echo "▸ 9. Compute pdt-v1"
curl -s -H "$SC" "$B/jobs/$JOB/pdt" | python3 -c "
import json,sys
d=json.load(sys.stdin)['data']['computed']
print('   status:',d['status'])
print('   value:',d['valueIso'])
print('   factors:',d['factors'])
for line in d['breakdown'][:5]: print('   -',line['label'],line.get('minutes'))
"

echo "▸ 10. Commit PDT"
curl -s -X POST -H "$SC" -H 'Content-Type: application/json' -d '{}' "$B/jobs/$JOB/pdt/commit" \
  | jqget "d['data']['kind']"

echo "▸ 11. Start and complete first task"
TECHID=$(curl -s -H "$FM" "$B/jobs/$JOB" | python3 -c "import json,sys;d=json.load(sys.stdin)['data'];print(d['assignedTechnicianId'] or '')")
echo "   assigned technician: $TECHID"
if [ -z "$TECHID" ]; then
  echo "   no technician assigned — allocation suggested a match, so assign manually"
  TECHID=$(curl -s -H "$FM" "$B/jobs/$JOB/allocation" | python3 -c "import json,sys;d=json.load(sys.stdin)['data'];print(d['suggestedTechnicianId'] or '')")
  curl -s -X POST -H "$FM" -H 'Content-Type: application/json' \
    -d "{\"technicianId\":\"$TECHID\",\"reason\":\"Manual assignment after allocation suggestion\"}" \
    "$B/jobs/$JOB/command/assign" > /dev/null
fi
TECH="X-User-Id: $TECHID"
# One running timer per technician (BUILD_SPEC §2): pause any active task first.
RUNNING=$(curl -s -H "$TECH" "$B/jobs" | python3 -c "
import json,sys
jobs=json.load(sys.stdin)['data']
print(' '.join([j['id'] for j in jobs if j['stage']=='IN_PROGRESS']))
")
for OTHER in $RUNNING; do
  curl -s -X POST -H "$TECH" -H 'Content-Type: application/json' \
    -d '{"reason":"Switching to the newly assigned job"}' \
    "$B/jobs/$OTHER/command/pauseTask" > /dev/null 2>&1 || true
done
OP=$(curl -s -H "$TECH" "$B/jobs/$JOB" | python3 -c "
import json,sys
d=json.load(sys.stdin)['data']
pending=[o for o in d['operations'] if o['status'] in ('NOT_STARTED','PAUSED')]
print(pending[0]['id'] if pending else '')
")
if [ -n "$OP" ]; then
  curl -s -X POST -H "$TECH" -H 'Content-Type: application/json' -d "{\"operationId\":\"$OP\"}" "$B/jobs/$JOB/command/startTask" \
    | python3 -c "import json,sys;d=json.load(sys.stdin);print('   startTask:', d.get('error',{}).get('message') if not d['ok'] else d['data']['job']['stage'])"
  curl -s -X POST -H "$TECH" -H 'Content-Type: application/json' -d "{\"operationId\":\"$OP\"}" "$B/jobs/$JOB/command/completeTask" \
    | python3 -c "import json,sys;d=json.load(sys.stdin);print('   completeTask:', d.get('error',{}).get('message') if not d['ok'] else d['data']['job']['stage'])"
else
  echo "   no pending task to start"
fi

echo "▸ 12. Raise spare request via voice"
SP=$(curl -s -X POST -H "$TECH" -H 'Content-Type: application/json' \
  -d '{"voiceTranscript":"front brake pads worn"}' "$B/jobs/$JOB/spares/request")
ITEM=$(echo "$SP" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['items'][0]['id'])")
echo "   item=$ITEM state=$(echo "$SP" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['items'][0]['state'])")"

echo "▸ 13. Floor Manager structures it"
curl -s -X POST -H "$FM" -H 'Content-Type: application/json' \
  -d '{"description":"Front brake pad set","partNumber":"RE-572015/B","quantity":1,"isBlocking":true}' \
  "$B/spares/$ITEM/structure" | jqget "d['data']['state']"

echo "▸ 14. Parts Manager quotes from SAP"
curl -s -X POST -H "$PM" -H 'Content-Type: application/json' -d '{}' "$B/spares/$ITEM/quote" \
  | jqget "d['data']['state'] + ' stock=' + str(d['data']['stockStatus']) + ' bin=' + str(d['data']['binLocation'])"

echo "▸ 15. SC records approval"
curl -s -X POST -H "$SC" -H 'Content-Type: application/json' \
  -d '{"approved":true,"channel":"WHATSAPP"}' "$B/spares/$ITEM/approve" | jqget "d['data']['state']"

echo "▸ 16. Parts Manager issues (SAP 261)"
curl -s -X POST -H "$PM" -H 'Content-Type: application/json' -d '{}' "$B/spares/$ITEM/issue" \
  | python3 -c "import json,sys;d=json.load(sys.stdin)['data'];print('   state:',d['item']['state'],'| sap doc:',d['sapDocumentNo'],'| autoPO:',d['autoPoRaised'])"

echo "▸ 17. SAP stock after issue"
curl -s -H "$PM" "$B/sim/sap" | python3 -c "
import json,sys
d=json.load(sys.stdin)['data']
p=[x for x in d['parts'] if x['partNumber']=='RE-572015/B'][0]
print('   stock:',p['stockQty'],'min:',p['minStockLevel'],'bin:',p['zoneCode']+'/'+p['rackCode']+'/'+p['binCode'])
print('   movements:',len(d['movements']),'| POs:',len(d['purchaseOrders']))
"

echo "▸ 18. Technician confirms pickup"
curl -s -X POST -H "$TECH" -H 'Content-Type: application/json' -d '{}' "$B/spares/$ITEM/pickup" | jqget "d['data']['state']"

echo "▸ 19. Complete all remaining tasks"
for OP2 in $(curl -s -H "$TECH" "$B/jobs/$JOB" | python3 -c "import json,sys;print(' '.join([o['id'] for o in json.load(sys.stdin)['data']['operations'] if o['status']!='COMPLETED']))"); do
  curl -s -X POST -H "$TECH" -H 'Content-Type: application/json' -d "{\"operationId\":\"$OP2\"}" "$B/jobs/$JOB/command/startTask" > /dev/null
  curl -s -X POST -H "$TECH" -H 'Content-Type: application/json' -d "{\"operationId\":\"$OP2\"}" "$B/jobs/$JOB/command/completeTask" > /dev/null
done
curl -s -H "$TECH" "$B/jobs/$JOB" | jqget "d['data']['stage']"

echo "▸ 20. FQI start + checklist + test ride + pass"
curl -s -X POST -H "$FQ" -H 'Content-Type: application/json' -d '{}' "$B/jobs/$JOB/command/startFqi" | jqget "d['data']['job']['stage']"
FQIDATA=$(curl -s -H "$FQ" "$B/jobs/$JOB/fqi")
CYCLE=$(echo "$FQIDATA" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['currentCycle']['id'])")
ANSWERS=$(echo "$FQIDATA" | python3 -c "
import json,sys
d=json.load(sys.stdin)['data']
print(json.dumps([{'itemId':i['id'],'result':'PASS','photoIds':[]} for i in d['checklist']['items']]))
")
curl -s -X POST -H "$FQ" -H 'Content-Type: application/json' \
  -d "{\"cycleId\":\"$CYCLE\",\"answers\":$ANSWERS,\"generalRemarks\":\"All checks passed.\"}" "$B/jobs/$JOB/fqi/answers" | jqget "len(d['data']['answers'])"
curl -s -X POST -H "$FQ" -H 'Content-Type: application/json' \
  -d "{\"cycleId\":\"$CYCLE\",\"outKm\":12400,\"inKm\":12412}" "$B/jobs/$JOB/fqi/test-ride" | jqget "d['data']['distanceKm']"

echo "▸ 21. Reject FQI (then re-pass)"
curl -s -X POST -H "$FQ" -H 'Content-Type: application/json' -d '{"reason":"Brake pedal free play out of spec"}' "$B/jobs/$JOB/command/rejectFqi" \
  | jqget "d['data']['job']['stage']"

echo "▸ 22. Re-open FQI and pass"
curl -s -X POST -H "$TECH" -H 'Content-Type: application/json' -d '{}' "$B/jobs/$JOB/command/startTask" > /dev/null 2>&1 || true
RWOP=$(curl -s -H "$TECH" "$B/jobs/$JOB" | python3 -c "import json,sys;d=json.load(sys.stdin)['data'];ops=[o['id'] for o in d['operations'] if o['status']!='COMPLETED'];print(ops[0] if ops else '')")
if [ -n "$RWOP" ]; then
  curl -s -X POST -H "$TECH" -H 'Content-Type: application/json' -d "{\"operationId\":\"$RWOP\"}" "$B/jobs/$JOB/command/completeTask" > /dev/null
fi
echo "   stage now: $(curl -s -H "$FQ" "$B/jobs/$JOB" | jqget "d['data']['stage']")"

STAGE=$(curl -s -H "$FQ" "$B/jobs/$JOB" | jqget "d['data']['stage']")
if [ "$STAGE" = "READY_FOR_FQI" ]; then
  curl -s -X POST -H "$FQ" -H 'Content-Type: application/json' -d '{}' "$B/jobs/$JOB/command/startFqi" > /dev/null
  FQIDATA=$(curl -s -H "$FQ" "$B/jobs/$JOB/fqi")
  CYCLE=$(echo "$FQIDATA" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['currentCycle']['id'])")
  ANSWERS=$(echo "$FQIDATA" | python3 -c "
import json,sys
d=json.load(sys.stdin)['data']
print(json.dumps([{'itemId':i['id'],'result':'PASS','photoIds':[]} for i in d['checklist']['items']]))
")
  curl -s -X POST -H "$FQ" -H 'Content-Type: application/json' \
    -d "{\"cycleId\":\"$CYCLE\",\"answers\":$ANSWERS,\"generalRemarks\":\"Rework verified.\"}" "$B/jobs/$JOB/fqi/answers" > /dev/null
  curl -s -X POST -H "$FQ" -H 'Content-Type: application/json' \
    -d "{\"cycleId\":\"$CYCLE\",\"outKm\":12412,\"inKm\":12420}" "$B/jobs/$JOB/fqi/test-ride" > /dev/null
  curl -s -X POST -H "$FQ" -H 'Content-Type: application/json' -d '{}' "$B/jobs/$JOB/command/passFqi" \
    | jqget "d['data']['job']['stage']"
fi

STAGE=$(curl -s -H "$SC" "$B/jobs/$JOB" | jqget "d['data']['stage']")
if [ "$STAGE" = "POST_WASH" ]; then
  curl -s -X POST -H "$WS" -H 'Content-Type: application/json' -d '{}' "$B/jobs/$JOB/command/startPostWash" > /dev/null
  curl -s -X POST -H "$WS" -H 'Content-Type: application/json' \
    -d '{"afterPhotoId":"wash-photo"}' "$B/jobs/$JOB/command/completePostWash" \
    | jqget "d['data']['job']['stage']"
fi

echo "▸ 23. Invoice"
curl -s -H "$SC" "$B/jobs/$JOB/invoice" | python3 -c "
import json,sys
d=json.load(sys.stdin)['data']['invoice']
print('   total: ₹', d['totalPaise']/100 if d else 'none', '| lines:', len(d['lines']) if d else 0)
"

echo "▸ 24. Start UPI payment"
PAY=$(curl -s -X POST -H "$SC" -H 'Content-Type: application/json' -d '{}' "$B/jobs/$JOB/payment/start")
ATTEMPT=$(echo "$PAY" | python3 -c "import json,sys;print(json.load(sys.stdin)['data']['attemptId'])")
echo "   attempt=$ATTEMPT"

echo "▸ 25. Simulate verified gateway callback (success)"
curl -s -X POST -H "$SC" -H 'Content-Type: application/json' -d '{"outcome":"SUCCEEDED"}' "$B/payments/$ATTEMPT/settle" \
  | python3 -c "import json,sys;d=json.load(sys.stdin)['data'];print('   state:',d['state'],'| msd:',d['msdConfirmed'],'| receipt:',d.get('receiptNo'),'| gatepass:',(d.get('gatePass') or {}).get('code'))"

echo "▸ 26. Duplicate callback must be idempotent"
curl -s -X POST -H "$SC" -H 'Content-Type: application/json' -d '{"outcome":"SUCCEEDED"}' "$B/payments/$ATTEMPT/settle" \
  | python3 -c "import json,sys;d=json.load(sys.stdin)['data'];print('   state:',d['state'],'(receipt unchanged)')"

GP=$(curl -s -H "$SC" "$B/jobs/$JOB/gate-pass" | python3 -c "import json,sys;d=json.load(sys.stdin)['data'];print(d['code'] if d else '')")
echo "▸ 27. Security verifies gate pass"
curl -s -X POST -H "$SEC" -H 'Content-Type: application/json' -d "{\"code\":\"$GP\"}" "$B/gate-pass/verify" \
  | python3 -c "import json,sys;d=json.load(sys.stdin)['data'];print('   valid:',d['valid'])"

echo "▸ 28. Handover closes the job"
curl -s -X POST -H "$SC" -H 'Content-Type: application/json' -d "{\"gatePassCode\":\"$GP\"}" "$B/jobs/$JOB/handover" \
  | jqget "d['data']['job']['stage']"

echo "▸ 29. Reports"
curl -s -H "$WM" "$B/reports" | python3 -c "
import json,sys
d=json.load(sys.stdin)['data']
for r in d: print('   -', r['title'], '| rows:', len(r['rows']), '| provisional:', r['provisional'])
"

echo "▸ 30. Cross-centre access denied"
curl -s -H 'X-User-Id: usr_sc_203' "$B/jobs/$JOB" | python3 -c "import json,sys;d=json.load(sys.stdin);print('   denied:', not d['ok'], d.get('error',{}).get('code'))"

echo "▸ 31. Audit trail"
curl -s -H "$WM" "$B/audit?jobId=$JOB" | python3 -c "
import json,sys
d=json.load(sys.stdin)['data']
print('   events:', len(d))
for e in d[:6]: print('   -', e['action'], 'by', e['actorLabel'])
"

echo ""
echo "✅ End-to-end flow complete"
