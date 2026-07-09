import axios from 'axios';
import fs from 'fs';

const xml = `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>TallySyncVouchers</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        <SVCURRENTCOMPANY>TEST_DIGIMILES</SVCURRENTCOMPANY>
        <SVFROMDATE>20260701</SVFROMDATE>
        <SVTODATE>20260731</SVTODATE>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="TallySyncVouchers" ISMODIFY="No">
            <TYPE>Voucher</TYPE>
            <FETCH>Date, VoucherTypeName, VoucherNumber, PartyLedgerName, Amount, Guid, AlterID, Narration, AllLedgerEntries, AllInventoryEntries, GSTVoucherDetails, UDF:GSTVoucherDetails</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;

axios.post('http://localhost:9000', xml, { headers: { 'Content-Type': 'text/xml' } })
  .then(res => {
    fs.writeFileSync('voucher_full.xml', res.data, 'utf8');
    console.log('Saved to voucher_full.xml');
  })
  .catch(err => console.error('Error:', err.message));
