import axios from 'axios';

async function run() {
  const url = 'http://localhost:9000';
  
  const xml = `<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY><IMPORTDATA>
    <REQUESTDESC>
      <REPORTNAME>All Masters</REPORTNAME>
      <STATICVARIABLES>
        <SVCURRENTCOMPANY>TEST_DIGIMILES</SVCURRENTCOMPANY>
      </STATICVARIABLES>
    </REQUESTDESC>
    <REQUESTDATA>
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <TDSNATUREOFPAYMENT NAME="Fees for Technical Services" ACTION="Create">
          <NAME>Fees for Technical Services</NAME>
          <SECTION>194J</SECTION>
          <PAYMENTCODE>94J</PAYMENTCODE>
          <RATE>10</RATE>
          <THRESHOLDLIMIT>30000</THRESHOLDLIMIT>
        </TDSNATUREOFPAYMENT>
      </TALLYMESSAGE>
    </REQUESTDATA>
  </IMPORTDATA></BODY>
</ENVELOPE>`;

  console.log("Creating TDS Nature...");
  try {
    const res = await axios.post(url, xml, { headers: { 'Content-Type': 'text/xml' }});
    console.log("Response:", res.data);
  } catch (err) {
    console.error("Error:", err.message);
  }
}

run();
