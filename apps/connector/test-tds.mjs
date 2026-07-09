import axios from 'axios';
import fs from 'fs';

const xml = `<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Voucher Register</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>TEST_DIGIMILES</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

axios.post('http://localhost:9000', xml, { headers: { 'Content-Type': 'text/xml' } })
  .then(res => {
    fs.writeFileSync('vouchers_for_tds_check.xml', res.data);
    console.log('Saved to vouchers_for_tds_check.xml. Size:', res.data.length);
  })
  .catch(console.error);
