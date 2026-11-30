#!/usr/bin/env node
/**
 * SpecRoute 목업 데이터 생성기
 *
 * - frontend/src/api/types.ts 의 계약 그대로 "API 응답 본문" JSON 을 만든다.
 * - 시드 고정 PRNG 를 써서 매번 같은 결과가 나온다(커밋해도 diff 가 안정적).
 * - 2단계에서는 같은 JSON 을 백엔드 계약 테스트(fixture)로 재사용한다.
 *
 * 실행: cd frontend && npm run gen:mock
 * 모든 서비스/인물/수치는 가상이다.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(__dirname, '../frontend/src/mocks/data');
fs.mkdirSync(OUT, { recursive: true });

// ───────────── 유틸 ─────────────
let s = 20261207;
function rand() {
  s |= 0; s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const ri = (a, b) => Math.floor(a + rand() * (b - a + 1));
const rf = (a, b, d = 3) => +(a + rand() * (b - a)).toFixed(d);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const NOW = Date.parse('2026-11-28T00:30:00Z');
const H = 3600e3, D = 24 * H;
const iso = (ms) => new Date(ms).toISOString().replace('.000', '');
const sha = (x) => crypto.createHash('sha1').update(String(x)).digest('hex').slice(0, 12);
const write = (name, data) => {
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(data, null, 2) + '\n');
  console.log('  wrote', name);
};
const pascal = (x) => x.charAt(0).toUpperCase() + x.slice(1);

// ───────────── 가상 사내 서비스 5종 ─────────────
// op 튜플: [controller, domainTag, method, path, operationId, summary, 원본 description,
//           purpose, useWhen, example, mock키워드[], table]
const SERVICES = [
  {
    key: 'order', displayName: '주문', pkg: 'order',
    domains: {
      intake: ['주문 접수·조회', '주문 생성, 수정, 단건/목록 조회와 이력'],
      delivery: ['배송', '배송 현황 조회, 배송지 변경'],
      claim: ['취소·반품·환불', '주문 취소, 반품 신청, 환불 요청 등 클레임'],
    },
    ops: [
      ['OrderController', 'intake', 'GET', '/api/orders/{orderId}', 'getOrder', '주문 조회', '주문 조회 API', '주문번호로 단건 주문의 현재 상태, 품목, 결제 금액, 배송지를 조회한다.', '주문번호가 주어지고 그 주문의 현재 상태를 알고 싶을 때', 'ORD-20261120-0031 주문 지금 어떤 상태야?', ['주문번호', '주문 상태', '주문 조회', '주문 확인'], 'TB_ORDER'],
      ['OrderController', 'intake', 'GET', '/api/orders', 'searchOrders', '주문 목록 조회', '', '기간, 고객, 주문 상태 조건으로 여러 주문을 검색한다. 페이지네이션 지원.', '조건(기간/상태/고객)으로 여러 주문을 찾을 때', '이번 주에 들어온 미결제 주문 목록 보여줘', ['주문 목록', '주문 내역', '미결제', '들어온 주문'], 'TB_ORDER'],
      ['OrderController', 'intake', 'POST', '/api/orders', 'createOrder', '주문 등록', '', '고객, 품목, 배송지를 받아 신규 주문을 생성하고 주문번호를 발급한다.', '새 주문을 접수/생성해야 할 때', '거래처 A에 노트북 20대 신규 주문 넣어줘', ['주문 등록', '신규 주문', '주문 접수', '주문 생성', '주문 넣', '구매주문'], 'TB_ORDER'],
      ['OrderController', 'intake', 'PUT', '/api/orders/{orderId}', 'updateOrder', '주문 수정', '주문 정보를 수정한다.', '결제 전 주문의 수량, 요청사항 등 주문 본문을 수정한다. 배송지는 배송 시작 전이라도 changeDeliveryAddress 를 쓴다.', '결제 전 주문의 수량/요청사항을 바꿀 때', '주문 수량을 10개에서 12개로 바꿔줘', ['주문 수정', '수량 변경', '수량', '요청사항'], 'TB_ORDER'],
      ['OrderController', 'intake', 'GET', '/api/orders/{orderId}/history', 'getOrderHistory', '주문 이력 조회', '', '주문의 상태 변경 이력(접수→결제→출고→완료)과 변경자, 변경 시각을 시간순으로 조회한다.', '언제 누가 상태를 바꿨는지 이력이 필요할 때', '이 주문 언제 출고 처리됐는지 이력 확인해줘', ['이력', '변경 이력', '처리됐', '히스토리'], 'TB_ORDER_HIST'],
      ['OrderItemController', 'intake', 'POST', '/api/orders/{orderId}/items', 'addOrderItem', '주문 품목 추가', '', '기존 주문에 품목(상품 코드, 수량)을 추가한다.', '이미 있는 주문에 상품을 더할 때', '기존 주문에 마우스 5개 추가해줘', ['품목 추가', '상품 추가', '추가해'], 'TB_ORDER_ITEM'],
      ['OrderItemController', 'intake', 'DELETE', '/api/orders/{orderId}/items/{itemId}', 'removeOrderItem', '주문 품목 삭제', '', '주문에서 특정 품목을 제외한다. 결제 전 주문만 가능.', '주문에서 일부 상품을 빼고 싶을 때', '주문에서 키보드는 빼줘', ['품목 삭제', '상품 제외', '빼줘', '빼고'], 'TB_ORDER_ITEM'],
      ['DeliveryController', 'delivery', 'GET', '/api/deliveries/{orderId}', 'getDelivery', '배송 조회', '배송 조회', '주문의 배송 상태, 택배사, 송장번호, 예상 도착일을 조회한다.', '배송이 어디쯤인지, 언제 도착하는지 알고 싶을 때', '주문한 거 언제 도착해? 송장번호 알려줘', ['배송 조회', '배송 현황', '배송 상태', '송장', '도착', '택배'], 'TB_DELIVERY'],
      ['DeliveryController', 'delivery', 'PUT', '/api/deliveries/{orderId}/address', 'changeDeliveryAddress', '배송지 변경', '', '출고 전 주문의 배송지 주소와 수령인 연락처를 변경한다.', '받는 주소나 수령인을 바꿀 때', '배송 주소를 본사 3층으로 바꿔줘', ['배송지 변경', '주소 변경', '배송 주소', '수령인', '배송지'], 'TB_DELIVERY'],
      ['ClaimController', 'claim', 'POST', '/api/claims/cancel', 'cancelOrder', '주문 취소', '', '출고 전 주문을 전체 취소한다. 결제는 자동 승인 취소된다. 출고 후에는 반품(requestReturn)을 쓴다.', '아직 출고되지 않은 주문을 없던 일로 할 때', '어제 넣은 주문 취소해줘', ['주문 취소', '취소해', '결제 취소'], 'TB_CLAIM'],
      ['ClaimController', 'claim', 'POST', '/api/claims/return', 'requestReturn', '반품 신청', '반품', '배송 완료된 주문의 반품을 신청한다. 반품 사유 코드와 회수지 정보가 필요하다.', '이미 받은 상품을 돌려보낼 때', '받은 모니터 불량이라 반품하고 싶어요', ['반품', '교환', '반송', '불량'], 'TB_CLAIM'],
      ['ClaimController', 'claim', 'POST', '/api/claims/refund', 'requestRefund', '환불 요청', '', '반품 승인 또는 취소된 주문의 환불 금액을 산정하고 환불을 요청한다.', '돈을 돌려받는 처리가 필요할 때', '반품 승인된 건 환불 언제 돼요?', ['환불', '돈 돌려', '결제 취소', '돌려받'], 'TB_REFUND'],
    ],
  },
  {
    key: 'settlement', displayName: '정산', pkg: 'settlement',
    domains: {
      calc: ['정산 집계', '정산 조회·실행·조정·다운로드'],
      invoice: ['세금계산서', '세금계산서 발행·조회·취소'],
      payout: ['지급', '대금 지급 내역과 지급 보류'],
    },
    ops: [
      ['SettlementController', 'calc', 'GET', '/api/settlements', 'searchSettlements', '정산 조회', '정산 목록', '정산월, 거래처, 상태 조건으로 정산 목록을 화면용으로 조회한다. 파일이 필요하면 exportSettlements.', '정산 현황을 화면에서 확인할 때', '10월 거래처별 정산 현황 보여줘', ['정산 조회', '정산 현황', '월 정산', '정산 목록'], 'TB_STL'],
      ['SettlementController', 'calc', 'GET', '/api/settlements/{stlId}', 'getSettlement', '정산 상세', '', '정산 건 하나의 금액 구성(매출, 수수료, 차감액)과 근거 주문을 조회한다.', '특정 정산 건의 금액 근거를 볼 때', 'STL-2610-114 정산 금액이 왜 이렇게 나왔는지 상세 보여줘', ['정산 상세', '정산 건', '금액 구성', '근거'], 'TB_STL_DTL'],
      ['SettlementController', 'calc', 'POST', '/api/settlements/run', 'runSettlement', '정산 실행', '정산 배치 실행', '지정 월의 정산 배치를 실행해 정산 건을 생성한다. 마감된 월은 재실행 불가.', '월 마감 정산을 돌릴 때', '11월 정산 돌려줘', ['정산 실행', '마감', '정산 배치', '정산 돌려'], 'TB_STL'],
      ['SettlementController', 'calc', 'GET', '/api/settlements/export', 'exportSettlements', '정산 내역 다운로드', '', '조건에 맞는 정산 내역을 엑셀(xlsx)/CSV 파일로 생성해 다운로드 URL을 반환한다.', '정산 내역을 파일로 받아야 할 때', '지난달 정산 내역 엑셀로 받아줘', ['다운로드', '엑셀', '내보내기', '파일로'], 'TB_STL'],
      ['SettlementController', 'calc', 'POST', '/api/settlements/{stlId}/adjust', 'adjustSettlement', '정산 조정', '', '확정 전 정산 건의 금액을 사유와 함께 가감 조정한다. 조정 이력이 남는다.', '정산 금액에 차액/오류가 있어 고칠 때', '정산 금액 3만원 차이 나는데 조정해줘', ['조정', '차액', '차이', '보정', '정정'], 'TB_STL_ADJ'],
      ['InvoiceController', 'invoice', 'POST', '/api/invoices', 'issueInvoice', '세금계산서 발행', '', '확정된 정산 건 기준으로 전자세금계산서를 발행한다.', '정산 확정 후 계산서를 끊을 때', '확정된 정산 건 세금계산서 발행해줘', ['세금계산서 발행', '계산서 발행', '발행해'], 'TB_INVOICE'],
      ['InvoiceController', 'invoice', 'GET', '/api/invoices/{invoiceNo}', 'getInvoice', '세금계산서 조회', '', '세금계산서 번호로 발행 상태, 공급가액, 세액, 국세청 전송 결과를 조회한다.', '계산서가 제대로 나갔는지 확인할 때', '계산서 국세청 전송됐는지 확인해줘', ['계산서 조회', '세금계산서 조회', '국세청', '전송됐'], 'TB_INVOICE'],
      ['InvoiceController', 'invoice', 'POST', '/api/invoices/{invoiceNo}/cancel', 'cancelInvoice', '세금계산서 취소', '', '발행된 세금계산서에 대해 수정(취소) 세금계산서를 발행한다.', '잘못 발행한 계산서를 취소할 때', '잘못 나간 세금계산서 취소해줘', ['계산서 취소', '발행 취소', '수정 세금계산서'], 'TB_INVOICE'],
      ['PaymentController', 'payout', 'GET', '/api/payouts', 'searchPayouts', '지급 내역 조회', '', '거래처별 대금 지급 예정/완료 내역과 지급 보류 여부를 조회한다.', '대금이 지급됐는지, 보류됐는지 볼 때', '지급 보류된 건 있는지 확인해줘', ['지급 내역', '지급 예정', '대금', '입금', '보류된'], 'TB_PAYOUT'],
      ['PaymentController', 'payout', 'POST', '/api/payouts/{payoutId}/hold', 'holdPayout', '지급 보류', '', '분쟁·서류 미비 등의 사유로 특정 지급 건을 보류 처리한다.', '지급을 멈춰야 할 때', '서류 미비라 이번 지급 보류 걸어줘', ['보류 걸', '보류 처리', '지급 정지', '보류해'], 'TB_PAYOUT'],
    ],
  },
  {
    key: 'hr', displayName: '인사', pkg: 'hr',
    domains: {
      employee: ['인사정보', '사원 정보 조회·변경, 발령'],
      attendance: ['근태·휴가', '휴가 신청/취소, 잔여 휴가, 근태 조회와 정정'],
      org: ['조직', '조직도와 부서원 조회'],
    },
    ops: [
      ['EmployeeController', 'employee', 'GET', '/api/employees/{empNo}', 'getEmployee', '사원 조회', '', '사번으로 사원의 소속, 직급, 입사일, 연락처를 조회한다.', '특정 사원의 인사 정보를 볼 때', 'EMP-104233 사원 소속 부서 알려줘', ['사원 조회', '직원 정보', '사번', '인사 정보', '직급'], 'TB_EMP'],
      ['EmployeeController', 'employee', 'GET', '/api/employees', 'searchEmployees', '사원 검색', '', '이름, 부서, 직급 조건으로 사원을 검색한다.', '이름이나 부서로 사람을 찾을 때', '품질팀에 김씨 성 가진 사람 찾아줘', ['사원 검색', '직원 목록', '사람 찾', '이름으로'], 'TB_EMP'],
      ['EmployeeController', 'employee', 'PUT', '/api/employees/{empNo}/contact', 'updateContact', '연락처 변경', '', '본인의 휴대전화, 이메일, 비상연락처를 변경한다.', '연락처 정보를 바꿀 때', '내 휴대폰 번호 바뀌었어, 변경해줘', ['연락처', '휴대폰 번호', '전화번호', '이메일 변경'], 'TB_EMP_CONTACT'],
      ['LeaveController', 'attendance', 'POST', '/api/leaves', 'requestLeave', '휴가 신청', '휴가 신청', '연차/반차/공가 등 휴가를 신청한다. 신청 시 휴가 결재가 자동 생성되므로 별도 결재 상신이 필요 없다.', '휴가·연차·반차를 쓰려고 할 때', '다음 주 금요일 연차 신청해줘', ['휴가', '연차', '반차', '휴가 신청'], 'TB_LEAVE'],
      ['LeaveController', 'attendance', 'GET', '/api/leaves/balance', 'getLeaveBalance', '잔여 휴가 조회', '', '사원의 올해 발생/사용/잔여 연차 일수를 조회한다.', '남은 연차가 며칠인지 궁금할 때', '나 연차 며칠 남았어?', ['잔여 연차', '남은 휴가', '며칠 남', '연차 며칠'], 'TB_LEAVE_BAL'],
      ['LeaveController', 'attendance', 'DELETE', '/api/leaves/{leaveId}', 'cancelLeave', '휴가 취소', '', '승인 전후의 휴가 신청을 취소한다. 사용일 이전에만 가능.', '신청한 휴가를 안 쓰게 됐을 때', '금요일 연차 취소할래', ['휴가 취소', '연차 취소'], 'TB_LEAVE'],
      ['AttendanceController', 'attendance', 'GET', '/api/attendance/{empNo}', 'getAttendance', '근태 조회', '', '기간별 출퇴근 시각, 근무시간, 지각/조퇴 여부를 조회한다.', '출퇴근 기록이나 근무시간을 볼 때', '이번 달 내 근무 시간 합계 알려줘', ['근태', '출퇴근', '근무 시간', '지각'], 'TB_ATTEND'],
      ['AttendanceController', 'attendance', 'POST', '/api/attendance/correction', 'requestAttendanceCorrection', '근태 정정 요청', '', '누락되거나 잘못 찍힌 출퇴근 기록의 정정을 요청한다.', '출근/퇴근 태그 누락을 고칠 때', '어제 퇴근 태그를 안 찍었어, 정정해줘', ['근태 정정', '태그', '안 찍', '출근 누락', '퇴근 기록'], 'TB_ATTEND_FIX'],
      ['OrgController', 'org', 'GET', '/api/org/units', 'getOrgTree', '조직도 조회', '', '전사 조직 트리(본부-실-팀)를 조회한다.', '조직 구조를 볼 때', '우리 본부 조직도 보여줘', ['조직도', '조직 구조', '본부'], 'TB_ORG'],
      ['OrgController', 'org', 'GET', '/api/org/units/{unitId}/members', 'getOrgMembers', '부서원 조회', '', '특정 부서의 소속 인원 목록과 직책을 조회한다.', '팀에 누가 있는지 볼 때', '품질팀 팀원 명단 줘', ['부서원', '팀원', '소속 인원', '명단'], 'TB_EMP'],
      ['EmployeeController', 'employee', 'POST', '/api/employees/{empNo}/transfer', 'transferEmployee', '인사 발령', '', '사원의 부서 이동, 직급 변경 등 인사 발령을 등록한다. 인사 담당자 전용.', '부서 이동/발령을 처리할 때', '다음 달 1일자로 품질팀으로 발령 등록해줘', ['발령', '부서 이동', '전보'], 'TB_EMP_HIST'],
    ],
  },
  {
    key: 'asset', displayName: '자산관리', pkg: 'asset',
    domains: {
      registry: ['자산 등록·조회', '자산 등록, 조회, 위치 변경, 감가상각'],
      rental: ['대여·반납', '장비 대여, 반납, 내 대여 현황'],
      lifecycle: ['폐기·실사', '자산 폐기 신청과 정기 실사'],
    },
    ops: [
      ['AssetController', 'registry', 'GET', '/api/assets/{assetNo}', 'getAsset', '자산 조회', '', '자산번호로 자산의 품목, 사양, 위치, 사용자, 상태를 조회한다.', '특정 자산의 정보를 볼 때', 'AST-77120 장비 누가 쓰고 있어?', ['자산 조회', '자산번호', '장비 정보', '누가 쓰'], 'TB_ASSET'],
      ['AssetController', 'registry', 'GET', '/api/assets', 'searchAssets', '자산 목록', '', '부서, 품목, 상태 조건으로 자산 목록을 조회한다.', '보유 자산 목록이 필요할 때', '우리 팀 보유 모니터 목록 뽑아줘', ['자산 목록', '보유 자산', '장비 목록', '보유'], 'TB_ASSET'],
      ['AssetController', 'registry', 'POST', '/api/assets', 'registerAsset', '자산 등록', '자산 등록', '신규 입고된 장비를 자산으로 등록하고 자산번호를 발급한다.', '새 장비가 들어와 자산으로 올릴 때', '새로 입고된 서버 3대 자산 등록해줘', ['자산 등록', '신규 자산', '장비 등록', '입고'], 'TB_ASSET'],
      ['AssetController', 'registry', 'PUT', '/api/assets/{assetNo}/location', 'moveAsset', '자산 위치 변경', '', '자산의 설치 장소(건물/층/랙)를 변경한다.', '장비를 다른 곳으로 옮길 때', '서버를 2층 전산실 랙 B로 옮겼어', ['위치 변경', '자산 이동', '옮겼', '설치 장소'], 'TB_ASSET_LOC'],
      ['AssetRentalController', 'rental', 'POST', '/api/rentals', 'rentAsset', '자산 대여', '', '노트북, 프로젝터 등 공용 장비의 대여를 신청한다.', '장비를 빌려 쓰려고 할 때', '다음 주 출장용 노트북 빌리고 싶어', ['대여', '빌리', '빌려', '장비 신청'], 'TB_RENTAL'],
      ['AssetRentalController', 'rental', 'POST', '/api/rentals/{rentalId}/return', 'returnAsset', '자산 반납', '', '대여 중인 장비를 반납 처리한다. 사용 가능한 장비를 돌려주는 것으로, 고장/노후 장비 처분은 disposeAsset.', '빌린 장비를 돌려줄 때', '빌린 노트북 반납은 어떻게 해요?', ['반납', '노트북 반납', '장비 반납', '돌려주', '돌려줄'], 'TB_RENTAL'],
      ['AssetRentalController', 'rental', 'GET', '/api/rentals/my', 'getMyRentals', '내 대여 현황', '', '로그인 사용자가 대여 중인 장비와 반납 예정일을 조회한다.', '내가 뭘 빌렸는지 볼 때', '내가 지금 빌린 장비 뭐 있어?', ['내 대여', '대여 현황', '빌린 장비'], 'TB_RENTAL'],
      ['AssetDisposalController', 'lifecycle', 'POST', '/api/disposals', 'disposeAsset', '자산 폐기 신청', '', '고장·노후 자산의 폐기(불용 처분)를 신청한다. 승인 후 장부에서 제외된다.', '못 쓰는 장비를 처분할 때', '고장 난 모니터 폐기 신청할게', ['폐기', '불용', '처분', '고장'], 'TB_DISPOSAL'],
      ['AssetDisposalController', 'lifecycle', 'POST', '/api/audits', 'startAudit', '자산 실사 시작', '', '부서 단위 자산 정기 실사를 시작하고 실사 대상 목록을 생성한다.', '정기 실사를 시작할 때', '이번 분기 자산 실사 시작해줘', ['실사', '재고 조사', '자산 점검'], 'TB_AUDIT'],
      ['AssetController', 'registry', 'GET', '/api/assets/{assetNo}/depreciation', 'getDepreciation', '감가상각 조회', '', '자산의 취득가, 누적 감가상각액, 장부가를 조회한다.', '장부가나 감가상각이 궁금할 때', '이 서버 장부가 얼마 남았어?', ['감가상각', '잔존가치', '장부가'], 'TB_ASSET_DEPR'],
    ],
  },
  {
    key: 'approval', displayName: '전자결재', pkg: 'approval',
    domains: {
      draft: ['기안·상신', '기안 작성, 결재 상신, 상신 회수'],
      process: ['결재 처리', '결재 대기, 승인, 반려, 결재선/대결'],
      docs: ['문서함', '결재 문서 조회·검색'],
    },
    ops: [
      ['DraftController', 'draft', 'POST', '/api/drafts', 'createDraft', '기안 작성', '', '양식(품의서, 지출결의 등)을 골라 기안 문서를 임시 저장한다.', '결재 문서를 새로 작성할 때', '장비 구매 품의서 기안 작성해줘', ['기안', '기안서', '품의', '작성'], 'TB_DRAFT'],
      ['DraftController', 'draft', 'POST', '/api/drafts/{draftId}/submit', 'submitDraft', '결재 상신', '결재 요청', '작성된 기안 문서를 결재선에 따라 상신한다. 휴가는 requestLeave 가 결재를 자동 생성하므로 여기서 다루지 않는다.', '작성한 기안을 결재 올릴 때', '작성한 품의서 결재 올려줘', ['상신', '결재 요청', '결재 올'], 'TB_DRAFT'],
      ['DraftController', 'draft', 'POST', '/api/drafts/{draftId}/withdraw', 'withdrawDraft', '상신 회수', '', '본인이 상신한 문서를 첫 결재자 처리 전에 회수한다.', '올린 결재를 다시 가져올 때', '방금 올린 결재 회수해줘', ['회수', '상신 취소', '다시 가져'], 'TB_DRAFT'],
      ['ApprovalController', 'process', 'GET', '/api/approvals/pending', 'getPendingApprovals', '결재 대기 목록', '', '로그인 사용자가 처리해야 할 결재 대기 문서 목록을 조회한다.', '내가 결재할 문서를 볼 때', '내가 결재해야 할 문서 몇 건이야?', ['결재 대기', '결재할', '결재해야', '미결'], 'TB_APPR'],
      ['ApprovalController', 'process', 'POST', '/api/approvals/{docId}/approve', 'approveDocument', '승인', '', '결재 대기 문서를 승인하고 다음 결재자에게 넘긴다.', '받은 결재를 승인할 때', '대기 중인 지출결의 승인 처리해줘', ['승인', '결재 승인'], 'TB_APPR'],
      ['ApprovalController', 'process', 'POST', '/api/approvals/{docId}/reject', 'rejectDocument', '반려', '', '결재 대기 문서를 사유와 함께 반려해 기안자에게 돌려보낸다.', '받은 결재를 반려할 때', '이 품의서 금액 근거 부족으로 반려해줘', ['반려', '결재 반려'], 'TB_APPR'],
      ['ApprovalLineController', 'process', 'PUT', '/api/approval-lines/{draftId}', 'updateApprovalLine', '결재선 변경', '', '상신 전 문서의 결재자/합의자/참조자 순서를 변경한다.', '결재자 구성을 바꿀 때', '결재선에 재무팀 합의 추가해줘', ['결재선', '결재자 변경', '합의'], 'TB_APPR_LINE'],
      ['ApprovalLineController', 'process', 'POST', '/api/approval-lines/delegate', 'setDelegate', '대결자 지정', '', '부재 기간 동안 결재를 대신 처리할 대결자를 지정한다.', '출장/휴가로 결재를 맡길 때', '출장 가는 동안 대결자 지정해줘', ['대결', '위임', '부재', '대리 결재'], 'TB_DELEGATE'],
      ['DocumentController', 'docs', 'GET', '/api/documents/{docId}', 'getDocument', '문서 조회', '', '결재 문서의 본문, 결재 진행 단계, 의견을 조회한다.', '특정 결재가 어디까지 진행됐는지 볼 때', '내 품의서 지금 누구한테 가 있어?', ['문서 조회', '결재 진행', '어디까지', '누구한테'], 'TB_DOC'],
      ['DocumentController', 'docs', 'GET', '/api/documents', 'searchDocuments', '문서함 검색', '', '기간, 양식, 상태로 완료/진행 결재 문서를 검색한다.', '지난 결재 문서를 찾을 때', '작년에 올린 장비 구매 품의 찾아줘', ['문서함', '완료 문서', '결재 문서 검색', '찾아줘'], 'TB_DOC'],
    ],
  },
];

// ───────────── 구분 안 되는 쌍 (사전 정의) ─────────────
const PAIRS = [
  ['order.cancelOrder', 'order.requestRefund', 0.82, 37, 'open', '"결제 취소" 표현이 양쪽에 매칭됨. cancelOrder 의 notFor 에 "결제만 되돌리는 요청 → requestRefund" 를 추가하고, 출고 여부를 판단 기준으로 명시하세요.', ['카드 결제 취소하고 싶어요', '결제한 거 취소하면 돈 언제 들어와요?']],
  ['order.updateOrder', 'order.changeDeliveryAddress', 0.76, 24, 'open', 'updateOrder 설명에 "배송지 제외"를 명시하고 예시 입력을 수량/요청사항 중심으로 바꾸세요.', ['주문 정보 중에 주소 좀 바꿔줘', '주문 수정해서 받는 곳 바꿔야 해']],
  ['hr.requestLeave', 'approval.submitDraft', 0.71, 41, 'open', '서로 다른 서비스 간 혼동. 휴가는 결재가 자동 생성됨을 양쪽 x-routing-hint 에 반영 완료 → 재평가 필요.', ['연차 쓰려고 결재 올리고 싶어', '휴가 결재 요청 어떻게 해']],
  ['settlement.searchSettlements', 'settlement.exportSettlements', 0.64, 18, 'open', '"내역을 받아" 표현이 조회/다운로드에 모두 쓰임. exportSettlements 예시에 파일 형식(엑셀/CSV)을 포함하세요.', ['10월 정산 내역 받아볼 수 있어?']],
  ['asset.returnAsset', 'asset.disposeAsset', 0.58, 12, 'open', '"회수" 표현 중의적. returnAsset=대여 장비 반환, disposeAsset=불용 처분으로 notFor 를 상호 지정하세요.', ['안 쓰는 노트북 회수해 가세요']],
  ['order.getOrder', 'order.getOrderHistory', 0.52, 9, 'resolved', '이력 요청 판단 기준(시간순/변경자)을 getOrderHistory 에 추가함 — 해결됨.', ['주문 처리 상황 알려줘']],
  ['approval.withdrawDraft', 'approval.rejectDocument', 0.47, 6, 'resolved', '주체(기안자 vs 결재자) 구분을 hint 에 명시 — 해결됨.', ['올라온 결재 취소해줘']],
];

// ───────────── 엔진 ─────────────
const ENGINES = [
  { id: 'jev', name: 'Jev', vendor: 'TypeSafe AI', kind: 'systemone', protocol: 'systemone-v1', endpoint: 'https://api.typesafe.example/v1/systemone', network: 'external', sendsDataExternally: true, contextTokens: 32000, license: '상용 API (가중치 비공개)', status: 'active', specVerified: false, costPer1kCallsKrw: 380, p50LatencyMs: 140, note: '외부망 데모 전용. 가상/공개 데이터만 전송.' },
  { id: 'kanana-decide', name: 'Kanana-2-v-decide', vendor: 'Kakao (오픈 모델)', kind: 'systemone', protocol: 'systemone-v1', endpoint: 'http://decide.internal:8000/v1/systemone', network: 'internal', sendsDataExternally: false, contextTokens: 32000, license: '상용 사용 가능 (구현 시 재확인)', status: 'standby', specVerified: false, costPer1kCallsKrw: 90, p50LatencyMs: 210, note: '사내 적용 1순위. 한국어 지원. 사양·라이선스 재확인 필요.' },
  { id: 'karpo-31b', name: 'Karpo Decision 31B', vendor: '오픈 모델', kind: 'systemone', protocol: 'systemone-v1', endpoint: 'http://karpo.internal:8000/v1/systemone', network: 'internal', sendsDataExternally: false, contextTokens: 32000, license: '구현 시 재확인', status: 'evaluating', specVerified: false, costPer1kCallsKrw: 160, p50LatencyMs: 390, note: 'GPU 요구량 큼. 평가 중.' },
  { id: 'mock', name: 'Mock (키워드)', vendor: 'ApiNavigation (로컬)', kind: 'mock', protocol: 'internal', endpoint: 'in-process', network: 'internal', sendsDataExternally: false, contextTokens: 0, license: '내장', status: 'standby', specVerified: true, costPer1kCallsKrw: 0, p50LatencyMs: 3, note: '개발/테스트용. 결정적 키워드 점수.' },
  { id: 'embedding-bge', name: '임베딩 검색 (bge-m3 + pgvector)', vendor: '비교 베이스라인', kind: 'embedding', protocol: 'openai-embeddings', endpoint: 'http://embed.internal:8001/v1/embeddings', network: 'internal', sendsDataExternally: false, contextTokens: 8192, license: 'MIT', status: 'evaluating', specVerified: true, costPer1kCallsKrw: 25, p50LatencyMs: 45, note: '평가 비교용. 확률 대신 유사도.' },
  { id: 'llm-internal', name: '사내 LLM 프롬프트 라우팅', vendor: '비교 베이스라인', kind: 'llm', protocol: 'openai-chat', endpoint: 'http://llm.internal:8000/v1/chat/completions', network: 'internal', sendsDataExternally: false, contextTokens: 32768, license: '오픈 모델', status: 'evaluating', specVerified: true, costPer1kCallsKrw: 36000, p50LatencyMs: 4200, note: '전체 operation 목록을 매 요청 프롬프트에 포함 (~18K tokens).' },
];

// ───────────── 카탈로그 생성 ─────────────
const services = [];
const operations = []; // summary
const details = {}; // id → detail
const keywords = {}; // mock 전용
const opRefs = {};
const opById = {};
const ref = (id) => opRefs[id];

const pairByOp = {};
PAIRS.forEach((p, i) => {
  const pid = `pair-${i + 1}`;
  [[p[0], p[1]], [p[1], p[0]]].forEach(([x, y]) => { (pairByOp[x] ||= []).push({ pid, other: y, overlap: p[2], occ: p[3], status: p[4] }); });
});

const PENDING = new Set(['order.cancelOrder', 'order.requestRefund', 'order.requestReturn', 'settlement.exportSettlements', 'asset.startAudit', 'hr.requestAttendanceCorrection']);
const MISSING = new Set(['asset.startAudit']);
const STALE = new Set(['approval.setDelegate']);

function sqlFor(kind, table, op) {
  const p = (op.path.match(/\{(\w+)\}/) || [])[1] || 'id';
  const col = p.replace(/[A-Z]/g, (m) => '_' + m).toUpperCase();
  if (kind === 'select') return `SELECT A.*\n  FROM ${table} A\n WHERE A.${col} = #{${p}}\n   AND A.DEL_YN = 'N'`;
  if (kind === 'insert') return `INSERT INTO ${table} (\n  ${col}, STATUS_CD, REG_ID, REG_DT\n) VALUES (\n  #{${p}}, #{statusCd}, #{userId}, SYSDATE\n)`;
  if (kind === 'delete') return `UPDATE ${table}\n   SET DEL_YN = 'Y', UPD_DT = SYSDATE\n WHERE ${col} = #{${p}}`;
  return `UPDATE ${table}\n   SET STATUS_CD = #{statusCd},\n       UPD_ID = #{userId}, UPD_DT = SYSDATE\n WHERE ${col} = #{${p}}`;
}
function kindOf(method, opId) {
  if (method === 'GET') return 'select';
  if (method === 'DELETE') return 'delete';
  if (method === 'PUT') return 'update';
  return /^(create|register|issue|request|add|rent|start|run|dispose|set)/.test(opId) ? 'insert' : 'update';
}

function buildCodePath(svc, op, commit) {
  const ctrlFile = `src/main/java/com/example/${svc.pkg}/web/${op.ctrl}.java`;
  const svcName = op.ctrl.replace('Controller', 'Service');
  const entity = op.table.replace(/^TB_/, '').split('_').map((w) => pascal(w.toLowerCase())).join('');
  const mapper = `${entity}Mapper`;
  const kind = kindOf(op.method, op.opId);
  const mapperMethod = `${kind}${entity}${kind === 'select' && op.method === 'GET' && !op.path.includes('{') ? 'List' : ''}`;
  const anno = { GET: 'GetMapping', POST: 'PostMapping', PUT: 'PutMapping', DELETE: 'DeleteMapping' }[op.method];
  const svcVar = svcName.charAt(0).toLowerCase() + svcName.slice(1);
  const mapVar = mapper.charAt(0).toLowerCase() + mapper.slice(1);
  const sql = sqlFor(kind, op.table, op);
  const l1 = ri(28, 180), l2 = ri(30, 220), l3 = ri(12, 60), l4 = ri(10, 140);
  const nodes = [
    { layer: 'controller', symbol: `${op.ctrl}#${op.opId}`, file: ctrlFile, line: l1, snippet: `@${anno}("${op.path}")\n@Operation(summary = "${op.summary}")\npublic ResponseEntity<?> ${op.opId}(...) {\n    return ResponseEntity.ok(${svcVar}.${op.opId}(...));\n}` },
    { layer: 'service', symbol: `${svcName}#${op.opId}`, file: `src/main/java/com/example/${svc.pkg}/service/${svcName}.java`, line: l2, snippet: `@Transactional${kind === 'select' ? '(readOnly = true)' : ''}\npublic ${pascal(op.opId)}Result ${op.opId}(...) {\n    ${kind === 'select' ? 'return ' : ''}${mapVar}.${mapperMethod}(param);\n}` },
    { layer: 'repository', symbol: `${mapper}#${mapperMethod}`, file: `src/main/java/com/example/${svc.pkg}/mapper/${mapper}.java`, line: l3, snippet: `${kind === 'select' ? 'List<Map<String,Object>>' : 'int'} ${mapperMethod}(Map<String,Object> param);` },
    { layer: 'mapper', symbol: `${mapper}.xml#${mapperMethod}`, file: `src/main/resources/mapper/${svc.pkg}/${mapper}.xml`, line: l4, snippet: `<${kind} id="${mapperMethod}" parameterType="map">` },
    { layer: 'sql', symbol: `${kind.toUpperCase()} ${op.table}`, file: `src/main/resources/mapper/${svc.pkg}/${mapper}.xml`, line: l4 + 1, snippet: sql },
  ];
  return { operationId: op.id, commit, sourceHash: sha(op.id + commit), analyzedAt: iso(NOW - ri(1, 60) * H), nodes, tables: [op.table] };
}

function buildHint(op, model = 'llm-internal-32b', promptVersion = 'hint-v3') {
  const notFor = (pairByOp[op.id] || []).map((p) => ({ operationId: p.other, reason: `${opById[p.other].useWhen} → ${ref(p.other).summary}(${p.other.split('.')[1]}) 사용` }));
  return {
    purpose: op.purpose,
    useWhen: [op.useWhen],
    notFor,
    examples: [op.example],
    generatedBy: { model, promptVersion, sourceHash: sha(op.id + 'c0'), generatedAt: iso(NOW - ri(3, 40) * D) },
  };
}

const svcCommit = {};
for (const svc of SERVICES) {
  const sid = `${svc.key}-service`;
  svcCommit[svc.key] = sha(svc.key + 'head').slice(0, 8);
  for (const t of svc.ops) {
    const [ctrl, dom, method, p, opId, summary, desc, purpose, useWhen, example, kw, table] = t;
    const id = `${svc.key}.${opId}`;
    opRefs[id] = { id, serviceId: sid, method, path: p, summary };
    svc._ops = svc._ops || [];
    svc._ops.push({ id, sid, ctrl, dom, method, path: p, opId, summary, desc, purpose, useWhen, example, kw, table });
    keywords[id] = kw;
    opById[id] = svc._ops[svc._ops.length - 1];
  }
}

for (const svc of SERVICES) {
  const sid = `${svc.key}-service`;
  const tagsMap = {};
  const domMap = {};
  let qSum = 0, qbSum = 0, enriched = 0, pendingReview = 0;
  for (const op of svc._ops) {
    const tagId = `${svc.key}.tag.${op.ctrl.replace('Controller', '').replace(/[A-Z]/g, (m, i) => (i ? '-' : '') + m.toLowerCase())}-controller`;
    const tagName = op.ctrl.replace(/[A-Z]/g, (m, i) => (i ? '-' : '') + m.toLowerCase());
    const domId = `${svc.key}.domain.${op.dom}`;
    (tagsMap[tagId] ||= { id: tagId, name: tagName, kind: 'controller', description: `${op.ctrl} (springdoc 기본 tag)`, operationIds: [] }).operationIds.push(op.id);
    (domMap[domId] ||= { id: domId, name: svc.domains[op.dom][0], kind: 'domain', description: svc.domains[op.dom][1], operationIds: [] }).operationIds.push(op.id);

    const pairs = pairByOp[op.id] || [];
    const openPairs = pairs.filter((x) => x.status === 'open');
    const qualityBefore = op.desc ? ri(42, 58) : ri(22, 38);
    const missing = MISSING.has(op.id);
    const quality = missing ? qualityBefore : Math.max(55, ri(84, 96) - openPairs.length * ri(7, 11) - (STALE.has(op.id) ? 9 : 0));
    const hintStatus = missing ? 'missing' : STALE.has(op.id) ? 'stale' : PENDING.has(op.id) ? 'pending' : 'approved';
    if (!missing) enriched++;
    if (PENDING.has(op.id)) pendingReview++;
    qSum += quality; qbSum += qualityBefore;

    const summary = { id: op.id, serviceId: sid, operationId: op.opId, method: op.method, path: op.path, summary: op.summary, tagId, domainTagId: domId, quality, qualityBefore, hintStatus, confusableCount: openPairs.length };
    operations.push(summary);

    const distinct = Math.max(30, 96 - openPairs.length * 22);
    const params = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', type: 'string', required: true, description: '' }));
    if (op.method === 'GET' && !op.path.includes('{')) params.push({ name: 'from', in: 'query', type: 'date', required: false, description: '' }, { name: 'page', in: 'query', type: 'integer', required: false, description: '페이지 번호' });
    if (op.method === 'POST' || op.method === 'PUT') params.push({ name: 'body', in: 'body', type: `${pascal(op.opId)}Request`, required: true, description: '' });

    details[op.id] = {
      ...summary,
      description: op.desc,
      routingHint: missing ? null : buildHint(op),
      qualityFactors: [
        { key: 'description', label: '원본 설명', score: op.desc ? ri(40, 60) : 10, weight: 0.15, note: op.desc ? '요약 수준(한 줄)' : '원본 description 없음' },
        { key: 'hint', label: '라우팅 힌트', score: missing ? 0 : STALE.has(op.id) ? 55 : ri(85, 98), weight: 0.35, note: missing ? 'x-routing-hint 미생성' : STALE.has(op.id) ? '코드 변경 후 미갱신(stale)' : 'purpose / useWhen / notFor 충족' },
        { key: 'distinctiveness', label: '구분성', score: distinct, weight: 0.3, note: openPairs.length ? `구분 안 되는 쌍 ${openPairs.length}건` : '유사 operation 과 확률 분리 양호' },
        { key: 'examples', label: '예시 입력', score: missing ? 0 : ri(70, 95), weight: 0.1, note: missing ? '예시 없음' : '예시 1건 이상' },
        { key: 'parameters', label: '파라미터 설명', score: ri(35, 80), weight: 0.1, note: '일부 파라미터 description 누락' },
      ],
      confusables: pairs.filter((x) => x.status === 'open').map((x) => ({ pairId: x.pid, other: ref(x.other), overlap: x.overlap, occurrences: x.occ })),
      codePath: buildCodePath(svc, op, svcCommit[svc.key]),
      parameters: params,
    };
  }
  const tags = Object.values(tagsMap), domainTags = Object.values(domMap);
  services.push({
    id: sid, key: svc.key, displayName: svc.displayName,
    baseUrl: `http://${svc.key}.svc.internal:8080`,
    spec: { source: 'springdoc', url: `http://${svc.key}.svc.internal:8080/v3/api-docs`, version: `1.${ri(3, 9)}.${ri(0, 12)}`, hash: sha(svc.key + 'spec'), lastSyncedAt: iso(NOW - ri(1, 20) * H) },
    repo: { url: `https://git.internal.example/demo/${svc.key}-service.git`, branch: 'main', framework: 'spring-boot-mybatis' },
    counts: { tags: tags.length, domainTags: domainTags.length, operations: svc._ops.length, enriched, pendingReview },
    avgQuality: Math.round(qSum / svc._ops.length), avgQualityBefore: Math.round(qbSum / svc._ops.length),
    tags, domainTags,
  });
}

write('catalog.json', { services, operations });
write('operations.json', details);
write('_mock-engine-keywords.json', keywords);

const pairs = PAIRS.map((p, i) => ({ id: `pair-${i + 1}`, a: ref(p[0]), b: ref(p[1]), overlap: p[2], occurrences: p[3], lastSeenAt: iso(NOW - ri(2, 90) * H), status: p[4], suggestion: p[5], examples: p[6] }));
write('confusable-pairs.json', pairs);

// tag 재구성 제안 (컨트롤러 단위 → 업무 도메인 단위)
const regroup = services.map((sv) => ({
  id: `regroup-${sv.key}`, serviceId: sv.id, status: sv.key === 'order' || sv.key === 'hr' ? 'applied' : 'proposed',
  generatedBy: 'llm-internal-32b · regroup-v1', createdAt: iso(NOW - ri(2, 14) * D),
  groups: sv.domainTags.map((d) => ({ domainTag: { id: d.id, name: d.name, description: d.description }, operationIds: d.operationIds, fromTags: [...new Set(d.operationIds.map((o) => sv.tags.find((t) => t.operationIds.includes(o)).name))] })),
  expectedEffect: { tagAccuracyBefore: rf(0.78, 0.86), tagAccuracyAfter: rf(0.93, 0.97) },
}));
write('tag-regroup-proposals.json', regroup);
write('engines.json', ENGINES);

const daily30 = [];
let dc = 0, lc = 0, req30 = 0;
const changeDays = { 27: 3, 25: 1, 22: 6, 18: 2, 15: 4, 11: 1, 8: 5, 4: 2, 2: 1, 1: 3, 0: 4 };
for (let d = 29; d >= 0; d--) {
  const dt = new Date(NOW - d * D);
  const we = [0, 6].includes(dt.getUTCDay());
  const requests = we ? ri(360, 560) : ri(1700, 2350) + (29 - d) * 6;
  const changed = changeDays[d] ?? 0;
  const llmCalls = changed ? changed + ri(0, 1) : 0;
  const decisionCalls = Math.round(requests * rf(1.85, 2.05));
  dc += decisionCalls; lc += llmCalls; req30 += requests;
  daily30.push({ date: dt.toISOString().slice(0, 10), requests, decisionCalls, llmCalls, changedEndpoints: changed });
}
// ───────────── 명세 보강 제안 ─────────────
const ENRICH = [
  { op: 'order.cancelOrder', reason: 'code-changed', run: 'run-142', mr: 318, files: [['src/main/java/com/example/order/service/ClaimService.java', 42, 6], ['src/main/resources/mapper/order/ClaimMapper.xml', 18, 2]],
    after: { purpose: '출고 전 주문을 전체 또는 품목 단위로 부분 취소한다. 결제는 취소 금액만큼 자동 승인 취소된다. 출고 후에는 반품(requestReturn)을 쓴다.', useWhen: ['아직 출고되지 않은 주문을 없던 일로 할 때', '주문 중 일부 품목만 취소할 때(부분 취소)'], examples: ['어제 넣은 주문 취소해줘', '주문한 것 중 키보드만 취소할게요'] } },
  { op: 'order.requestRefund', reason: 'code-changed', run: 'run-142', mr: 318, files: [['src/main/java/com/example/order/service/RefundService.java', 57, 12], ['src/main/resources/mapper/order/RefundMapper.xml', 9, 3]],
    after: { purpose: '반품 승인 또는 취소된 주문의 환불 금액을 산정(반품 배송비 차감 포함)하고 환불을 요청한다. 결제 수단으로 환불되며 처리 예정일을 반환한다.', useWhen: ['돈을 돌려받는 처리가 필요할 때', '환불 금액이나 환불 예정일을 확인·요청할 때'], examples: ['반품 승인된 건 환불 언제 돼요?', '환불 금액에서 배송비 빠지나요?'] } },
  { op: 'order.requestReturn', reason: 'code-changed', run: 'run-142', mr: 318, files: [['src/main/java/com/example/order/web/ClaimController.java', 8, 2], ['src/main/java/com/example/order/dto/ReturnRequest.java', 6, 1]],
    after: { purpose: '배송 완료된 주문의 반품을 신청한다. 반품 사유 코드(필수)와 회수지 정보가 필요하다.', useWhen: ['이미 받은 상품을 돌려보낼 때'], examples: ['받은 모니터 불량이라 반품하고 싶어요'] } },
  { op: 'settlement.exportSettlements', reason: 'code-changed', run: 'run-141', mr: 77, files: [['src/main/java/com/example/settlement/service/SettlementExportService.java', 33, 4], ['src/main/resources/mapper/settlement/StlMapper.xml', 14, 0]],
    after: { purpose: '조건에 맞는 정산 내역을 엑셀(xlsx)/CSV 파일로 생성해 다운로드 URL을 반환한다. 반품 차감액 컬럼이 포함된다.', useWhen: ['정산 내역을 파일(엑셀/CSV)로 받아야 할 때'], examples: ['지난달 정산 내역 엑셀로 받아줘', '정산 CSV 파일 내려받기'] } },
  { op: 'asset.startAudit', reason: 'new-endpoint', run: 'run-140', mr: 52, files: [['src/main/java/com/example/asset/web/AssetDisposalController.java', 24, 0], ['src/main/java/com/example/asset/service/AuditService.java', 88, 0], ['src/main/resources/mapper/asset/AuditMapper.xml', 31, 0]],
    after: { purpose: '부서 단위 자산 정기 실사를 시작하고 실사 대상 목록을 생성한다. 실사 기간 중에는 해당 부서 자산의 위치 변경이 제한된다.', useWhen: ['정기/수시 자산 실사를 시작할 때'], examples: ['이번 분기 자산 실사 시작해줘'] } },
  { op: 'hr.requestAttendanceCorrection', reason: 'low-quality', run: null, mr: null, files: [],
    after: { purpose: '누락되거나 잘못 찍힌 출퇴근 태그 기록의 정정을 요청한다. 근거(사유)를 함께 받으며 팀장 확인 후 반영된다.', useWhen: ['출근/퇴근 태그 누락이나 오기록을 고칠 때'], examples: ['어제 퇴근 태그를 안 찍었어, 정정해줘'] } },
  { op: 'approval.submitDraft', reason: 'manual', run: null, mr: null, files: [], status: 'approved', reviewedBy: '명세담당 B',
    after: { purpose: '작성된 기안 문서를 결재선에 따라 상신한다. 휴가는 requestLeave 가 결재를 자동 생성하므로 여기서 다루지 않는다.', useWhen: ['작성한 기안을 결재 올릴 때'], examples: ['작성한 품의서 결재 올려줘'] } },
  { op: 'order.getOrderHistory', reason: 'manual', run: null, mr: null, files: [], status: 'approved', reviewedBy: '명세담당 A',
    after: { purpose: '주문의 상태 변경 이력(접수→결제→출고→완료)과 변경자, 변경 시각을 시간순으로 조회한다.', useWhen: ['언제 누가 상태를 바꿨는지 이력이 필요할 때'], examples: ['이 주문 언제 출고 처리됐는지 이력 확인해줘'] } },
  { op: 'settlement.adjustSettlement', reason: 'code-changed', run: 'run-139', mr: 75, files: [['src/main/java/com/example/settlement/service/SettlementService.java', 12, 9]], status: 'rejected', reviewedBy: '명세담당 B',
    after: { purpose: '정산 건의 금액을 조정한다.', useWhen: ['정산 금액을 바꿀 때'], examples: ['정산 금액 조정해줘'] } },
];
const proposals = ENRICH.map((e, i) => {
  const d = details[e.op];
  const svcKey = e.op.split('.')[0];
  const commit = e.run ? sha(e.run).slice(0, 8) : svcCommit[svcKey];
  const after = { ...e.after, notFor: d.routingHint?.notFor ?? [], generatedBy: { model: 'llm-internal-32b', promptVersion: 'hint-v3', sourceHash: sha(e.op + commit), generatedAt: iso(NOW - (i + 1) * 5 * H) } };
  return {
    id: `enr-${String(1040 - i)}`,
    operation: ref(e.op),
    trigger: e.run ? { type: 'ci', pipelineRunId: e.run, commit, mrIid: e.mr } : { type: 'manual' },
    reason: e.reason,
    changedFiles: e.files.map(([p, a, dl]) => ({ path: p, additions: a, deletions: dl })),
    codePath: { ...d.codePath, commit },
    originalDescription: d.description,
    before: e.reason === 'new-endpoint' ? null : d.routingHint ?? null,
    after,
    llm: { model: 'llm-internal-32b', endpoint: 'http://llm.internal:8000/v1', promptTokens: ri(1400, 3600), completionTokens: ri(180, 420), latencyMs: ri(2600, 7800) },
    status: e.status ?? 'pending',
    createdAt: iso(NOW - (i + 1) * 5 * H),
    ...(e.reviewedBy ? { reviewedBy: e.reviewedBy } : {}),
  };
});
write('enrichment-proposals.json', {
  summary: { totalOperations: operations.length, cacheHits: operations.length - 4, regenerated: 4, pending: proposals.filter((p) => p.status === 'pending').length, llmCalls30d: lc, llmTokens30d: lc * 2950 },
  items: proposals,
});

// ───────────── 프로파일 ─────────────
const ALL_SVC = services.map((x) => x.id);
const profiles = [
  { id: 'agent-tools', name: 'AI 에이전트 도구 라우팅', useCase: 'agent-tools', description: '요청마다 필요한 operation 만 골라 에이전트(MCP)에 도구로 노출한다. 도구 수가 늘어도 에이전트 컨텍스트가 커지지 않는다.', inputType: 'natural-language', scope: { serviceIds: ALL_SVC, tagMode: 'domain' }, questions: { tag: '다음 요청을 처리하려면 어떤 업무 영역의 API 가 필요한가?', operation: '이 요청을 처리하는 데 필요한 API 를 모두 고르시오.' }, selection: 'multi', maxSelections: 5, thresholds: { tag: 0.5, operation: 0.55, ambiguityGap: 0.12 }, engineId: 'jev', masking: true, fewShot: { enabled: true, count: 4 }, actions: [{ type: 'mcp-expose', label: '선택된 operation 을 MCP 도구로 노출', on: 'auto', config: { server: 'specroute-mcp', ttlSec: '300' } }, { type: 'handoff', label: '도구 미선정 시 사용자에게 되묻기', on: 'handoff', config: { mode: 'clarify' } }], status: 'active', stats: { requests7d: 6920, autoRate: 0.91, handoffRate: 0.09, accuracy: 0.936, p50LatencyMs: 290 }, createdAt: iso(NOW - 60 * D), updatedAt: iso(NOW - 2 * D) },
  { id: 'cr-impact', name: 'CR 영향 분석', useCase: 'cr-impact', description: '변경요청서(CR)를 받아 수정 대상 operation 을 다중 선택하고, 코드 경로 규모로 공수 산정을 보조한다.', inputType: 'change-request', scope: { serviceIds: ALL_SVC, tagMode: 'domain' }, questions: { tag: '이 변경요청을 반영하려면 어떤 업무 영역을 수정해야 하는가?', operation: '이 변경요청으로 수정이 필요한 API 를 모두 고르시오.' }, selection: 'multi', maxSelections: 8, thresholds: { tag: 0.45, operation: 0.6, ambiguityGap: 0.1 }, engineId: 'kanana-decide', masking: false, fewShot: { enabled: true, count: 3 }, actions: [{ type: 'report', label: '영향 operation · 코드 경로 · 추정 공수 리포트', on: 'always', config: { format: 'html' } }, { type: 'ticket', label: '이슈 트래커에 하위 작업 생성', on: 'auto', config: { project: 'CR', issueType: 'Sub-task' } }], status: 'active', stats: { requests7d: 184, autoRate: 0.72, handoffRate: 0.28, accuracy: 0.882, p50LatencyMs: 520 }, createdAt: iso(NOW - 45 * D), updatedAt: iso(NOW - 6 * D) },
  { id: 'if-mapping', name: '연계 인터페이스 매핑', useCase: 'interface-mapping', description: '외부 시스템 전문·필드 설명을 받아 우리 측 대응 API 를 찾는다. 연계 설계서 초안 작성을 돕는다.', inputType: 'interface-spec', scope: { serviceIds: ['order-service', 'settlement-service', 'asset-service'], tagMode: 'domain' }, questions: { tag: '이 외부 전문을 수신/처리하는 업무 영역은?', operation: '이 외부 전문에 대응하는 우리 측 API 는?' }, selection: 'single', maxSelections: 1, thresholds: { tag: 0.6, operation: 0.7, ambiguityGap: 0.15 }, engineId: 'kanana-decide', masking: false, fewShot: { enabled: false, count: 0 }, actions: [{ type: 'webhook', label: '연계 설계서 초안 생성 웹훅', on: 'auto', config: { url: 'http://docgen.internal/hooks/if-mapping' } }, { type: 'handoff', label: '연계 담당자 검토 큐', on: 'handoff', config: { queue: 'if-review' } }], status: 'active', stats: { requests7d: 96, autoRate: 0.78, handoffRate: 0.22, accuracy: 0.903, p50LatencyMs: 330 }, createdAt: iso(NOW - 30 * D), updatedAt: iso(NOW - 9 * D) },
  { id: 'voc', name: 'VOC/문의 라우팅', useCase: 'voc', description: '사내 문의를 담당 API(셀프서비스)로 연결한다. API 와 무관한 문의는 "해당 없음"으로 판정해 담당자에게 이관한다.', inputType: 'inquiry', scope: { serviceIds: ALL_SVC, tagMode: 'domain' }, questions: { tag: '이 문의는 어떤 업무 영역에 해당하는가?', operation: '이 문의를 해결할 수 있는 API 는?' }, selection: 'single', maxSelections: 1, thresholds: { tag: 0.6, operation: 0.65, ambiguityGap: 0.15 }, engineId: 'jev', masking: true, fewShot: { enabled: true, count: 5 }, actions: [{ type: 'webhook', label: '셀프서비스 링크 회신', on: 'auto', config: { url: 'http://helpdesk.internal/hooks/reply' } }, { type: 'ticket', label: '헬프데스크 티켓 생성(이관)', on: 'handoff', config: { queue: 'helpdesk-general' } }], status: 'active', stats: { requests7d: 5280, autoRate: 0.81, handoffRate: 0.19, accuracy: 0.917, p50LatencyMs: 260 }, createdAt: iso(NOW - 52 * D), updatedAt: iso(NOW - 4 * D) },
];
write('profiles.json', profiles);

const EXAMPLES = [
  { profileId: 'agent-tools', title: '복수 도구 필요', input: '지난달 정산 내역을 엑셀로 받아서, 지급 보류된 건이 있는지도 같이 확인해줘' },
  { profileId: 'agent-tools', title: '단일 도구', input: '주문한 거 언제 도착해? 송장번호 알려줘' },
  { profileId: 'agent-tools', title: '서비스 2곳에 걸친 요청', input: '다음 주 출장 가는 동안 대결자 지정해 주고, 출장용 노트북도 빌려줘' },
  { profileId: 'agent-tools', title: '해당 없음', input: '오늘 점심 메뉴 추천해줘' },
  { profileId: 'cr-impact', title: 'CR-2026-041', input: '[CR-2026-041] 반품 신청 시 반품 사유 코드를 필수값으로 변경. 환불 요청 금액 산정 시 반품 배송비 차감 로직 추가. 정산 내역 다운로드 엑셀에 반품 차감액 컬럼 추가.' },
  { profileId: 'cr-impact', title: 'CR-2026-052', input: '[CR-2026-052] 휴가 신청 시 잔여 연차 부족하면 신청 불가 처리. 잔여 휴가 조회 화면에 이월 연차 별도 표기.' },
  { profileId: 'if-mapping', title: 'IF-PO-201 구매주문 수신', input: '외부 전문 IF-PO-201 (구매주문 수신). 필드: PO_NO(구매주문번호), VENDOR_CD(거래처코드), DLV_ADDR(배송지), ITEM_LIST(품목·수량). 수신 시 우리 측에 신규 주문 생성 필요.' },
  { profileId: 'if-mapping', title: 'IF-AR-310 정산 확정 통보', input: '외부 전문 IF-AR-310 (월 정산 확정 통보). 필드: STL_YM(정산월), VENDOR_CD, AMT. 수신 후 확정된 정산 건 세금계산서 발행 요청.' },
  { profileId: 'voc', title: '반납 문의', input: '빌린 노트북 반납은 어떻게 해요? 회신은 010-1234-5678 로 부탁드려요' },
  { profileId: 'voc', title: '해당 없음 (주차)', input: '회사 주차 등록은 어떻게 하나요?' },
  { profileId: 'voc', title: '구분 모호 (결제 취소)', input: '카드 결제 취소하고 싶어요' },
  { profileId: 'voc', title: '임계값 미달 (휴가 vs 결재)', input: '다음 주 금요일 연차 쓰려고 하는데 결재 올리고 싶어' },
];
write('playground-examples.json', EXAMPLES);

// ───────────── 라우팅 로그 / 이관 큐 ─────────────
const POOL = {
  'agent-tools': [
    ['주문 ORD-****-0031 상태 알려줘', ['order.getOrder']], ['이번 주 미결제 주문 목록 뽑아줘', ['order.searchOrders']], ['송장번호 확인해줘', ['order.getDelivery']], ['지난달 정산 엑셀로 받아줘', ['settlement.exportSettlements']], ['지급 보류된 건 있어?', ['settlement.searchPayouts']], ['나 연차 며칠 남았어?', ['hr.getLeaveBalance']], ['내가 결재할 문서 보여줘', ['approval.getPendingApprovals']], ['품질팀 팀원 명단', ['hr.getOrgMembers']], ['서버 장부가 얼마야', ['asset.getDepreciation']], ['연차 쓰려고 결재 올리고 싶어', ['hr.requestLeave']], ['주문 정보 중에 주소 좀 바꿔줘', ['order.changeDeliveryAddress']], ['오늘 날씨 어때', null],
  ],
  'cr-impact': [
    ['[CR] 반품 사유 코드 필수화', ['order.requestReturn']], ['[CR] 정산 다운로드 컬럼 추가', ['settlement.exportSettlements']], ['[CR] 휴가 신청 잔여 연차 체크', ['hr.requestLeave', 'hr.getLeaveBalance']], ['[CR] 결재선 합의자 최대 5명 제한', ['approval.updateApprovalLine']], ['[CR] 자산 폐기 승인 2단계', ['asset.disposeAsset']], ['[CR] 공통 로그 포맷 변경', null],
  ],
  'if-mapping': [
    ['IF-PO-201 구매주문 수신', ['order.createOrder']], ['IF-AR-310 정산 확정 통보', ['settlement.issueInvoice']], ['IF-DL-120 배송 상태 회신', ['order.getDelivery']], ['IF-AS-402 자산 입고 통보', ['asset.registerAsset']], ['IF-PY-220 지급 결과 통보', ['settlement.searchPayouts']],
  ],
  voc: [
    ['노트북 반납 어떻게 해요?', ['asset.returnAsset']], ['연차 취소하고 싶어요', ['hr.cancelLeave']], ['퇴근 태그를 안 찍었어요', ['hr.requestAttendanceCorrection']], ['결재 대기 문서가 안 보여요', ['approval.getPendingApprovals']], ['카드 결제 취소하고 싶어요', ['order.requestRefund']], ['회사 주차 등록 문의', null], ['사내 식당 운영시간', null], ['휴대폰 번호 변경', ['hr.updateContact']], ['계산서 국세청 전송 확인', ['settlement.getInvoice']],
  ],
};
const WEIGHT = { 'agent-tools': 0.52, 'cr-impact': 0.08, 'if-mapping': 0.06, voc: 0.34 };
const pickProfile = () => { let r = rand(), acc = 0; for (const [k, w] of Object.entries(WEIGHT)) { acc += w; if (r < acc) return k; } return 'voc'; };
const logs = [];
const handoffs = [];
for (let i = 0; i < 240; i++) {
  const pid = pickProfile();
  const prof = profiles.find((p) => p.id === pid);
  const [text, target] = pick(POOL[pid]);
  const t = NOW - i * ri(18, 52) * 60e3;
  const hard = /결재 올리|주소 좀|결제 취소|회수/.test(text);
  let topP = target ? (hard ? rf(0.38, 0.72) : rand() < 0.88 ? rf(0.7, 0.99) : rf(0.35, 0.69)) : rf(0.1, 0.45);
  const thr = prof.thresholds.operation;
  let outcome = target ? (topP >= thr ? 'auto' : 'handoff') : rand() < 0.75 ? 'none' : 'handoff';
  const top = target ? ref(target[0]) : null;
  const fbR = rand();
  const feedback = outcome === 'auto' ? (fbR < 0.18 ? { status: 'confirmed' } : fbR < 0.21 ? { status: 'corrected', correctedTo: [pick(Object.keys(opRefs))] } : { status: 'none' }) : { status: 'none' };
  const engineId = prof.engineId;
  const entry = { id: `rt-${(90000 - i).toString(36)}`, createdAt: iso(t), profileId: pid, inputPreview: text, outcome, top, topP: +topP.toFixed(3), engineId, latencyMs: ri(Math.round(prof.stats.p50LatencyMs * 0.6), Math.round(prof.stats.p50LatencyMs * 1.8)), feedback };
  logs.push(entry);
  if (outcome !== 'auto' && handoffs.length < 14 && i < 120) {
    const alt = Object.keys(opRefs).filter((x) => !target?.includes(x));
    const c1 = target ? target[0] : pick(alt);
    const conf = PAIRS.find((p) => p[0] === c1 || p[1] === c1);
    const c2 = conf ? (conf[0] === c1 ? conf[1] : conf[0]) : pick(alt);
    const p1 = +topP.toFixed(3), p2 = +Math.min(p1 - 0.02, rf(0.15, p1)).toFixed(3);
    handoffs.push({ id: `ho-${700 + handoffs.length}`, routeId: entry.id, createdAt: entry.createdAt, profileId: pid, input: text, reason: !target ? 'none-selected' : p1 - p2 < prof.thresholds.ambiguityGap ? 'ambiguous' : 'below-threshold', candidates: [{ op: ref(c1), p: p1 }, { op: ref(c2), p: Math.max(0.02, p2) }, { op: ref(pick(alt)), p: rf(0.01, 0.08) }], status: 'open' });
  }
}
write('route-requests.json', { items: logs, total: 12480, page: 0, size: logs.length });
write('handoff-queue.json', { items: handoffs, total: handoffs.length, page: 0, size: handoffs.length });

// 모니터 통계
const hist = [];
for (let b = 0; b < 20; b++) {
  const bin = +(b * 0.05).toFixed(2);
  const auto = bin >= 0.6 ? Math.round(30 * Math.exp((bin - 0.6) * 7.2) + ri(0, 40)) : 0;
  const handoff = bin < 0.65 ? Math.round(110 * Math.exp(-Math.pow((bin - 0.45) / 0.16, 2)) + ri(8, 30)) : 0;
  hist.push({ bin, auto: bin >= 0.65 ? auto : 0, handoff });
}
const daily7 = [];
for (let d = 6; d >= 0; d--) { const dt = new Date(NOW - d * D); const we = [0, 6].includes(dt.getUTCDay()); daily7.push({ date: dt.toISOString().slice(0, 10), requests: we ? ri(380, 560) : ri(1950, 2350), autoRate: rf(0.82, 0.89) }); }
const misclass = [];
for (let w = 11; w >= 0; w--) { const dt = new Date(NOW - w * 7 * D); misclass.push({ week: dt.toISOString().slice(0, 10), rate: +Math.max(0.021, 0.094 - (11 - w) * 0.0062 + rf(-0.006, 0.006)).toFixed(3), corrected: ri(14, 46) }); }
const totReq = 12480, tAuto = Math.round(totReq * 0.857), tNone = Math.round(totReq * 0.031);
write('monitor-stats.json', { range: '7d', totals: { requests: totReq, auto: tAuto, handoff: totReq - tAuto - tNone, none: tNone }, threshold: 0.65, confidenceHistogram: hist, daily: daily7, misclassTrend: misclass });

// ───────────── 파이프라인 ─────────────
const STAGE_LABEL = { detect: '변경 감지', analyze: '영향 분석', regenerate: '설명 재생성', gate: '검증 게이트', 'spec-mr': '검토 요청', approve: '사람 승인', publish: '반영' };
function stages(spec) {
  return Object.keys(STAGE_LABEL).map((k) => ({ key: k, label: STAGE_LABEL[k], status: spec[k]?.[0] ?? 'success', durationMs: spec[k]?.[1] ?? ri(2000, 9000), summary: spec[k]?.[2] ?? '' }));
}
const RUNS = [
  { n: 142, svc: 'order', st: 'awaiting-approval', mr: [318, '부분 취소 및 환불 배송비 차감', 'feature/partial-cancel'], ops: ['order.cancelOrder', 'order.requestRefund', 'order.requestReturn'], files: ['ClaimService.java', 'ClaimMapper.xml', 'RefundService.java', 'RefundMapper.xml', 'ReturnRequest.java'],
    stages: { detect: ['success', 1800, 'diff 7 files, +131 −26'], analyze: ['success', 6400, '영향 operation 3 / 12 (호출 경로 역추적)'], regenerate: ['success', 18600, 'LLM 3회 · 8,912 tokens · 캐시 적중 9'], gate: ['success', 41200, '린트 통과 · 정확도 93.1→93.6% · 모호 쌍 변화 없음'], 'spec-mr': ['success', 2100, '검토 #319 등록'], approve: ['waiting', 0, '승인 1/2 대기'], publish: ['pending', 0, ''] },
    gate: [['spec-lint', 'passed', null, ['x-routing-hint 스키마 검증 3/3 통과', 'notFor 대상 operationId 존재 확인']], ['regression', 'passed', [0.931, 0.936, 0.005, -0.01, '%'], ['agent-tools 평가셋 312건', '오답 → 정답 3건, 정답 → 오답 1건']], ['ambiguity', 'passed', [5, 5, 0, 0, '쌍'], ['신규 모호 쌍 없음']]], specMr: [319, 'open', 1, 2] },
  { n: 141, svc: 'settlement', st: 'failed', mr: [77, '정산 다운로드 반품 차감액 컬럼', 'feature/stl-export-return'], ops: ['settlement.exportSettlements', 'settlement.searchSettlements'], files: ['SettlementExportService.java', 'StlMapper.xml'],
    stages: { detect: ['success', 1500, 'diff 2 files, +47 −4'], analyze: ['success', 5100, '영향 operation 2 / 10'], regenerate: ['success', 12100, 'LLM 2회 · 5,640 tokens'], gate: ['failed', 38800, '회귀 정확도 −3.3%p (허용 −1.0%p) · 모호 쌍 +1'], 'spec-mr': ['skipped', 0, '게이트 실패로 생략'], approve: ['skipped', 0, ''], publish: ['skipped', 0, ''] },
    gate: [['spec-lint', 'passed', null, ['스키마 검증 2/2 통과']], ['regression', 'failed', [0.924, 0.891, -0.033, -0.01, '%'], ['agent-tools 평가셋: "정산 내역 받아줘" 류 7건이 exportSettlements 로 쏠림', '정답 searchSettlements → 오답 exportSettlements: 9건', '정답 → 오답 9건, 오답 → 정답 2건']], ['ambiguity', 'failed', [5, 6, 1, 0, '쌍'], ['신규: settlement.searchSettlements ↔ settlement.exportSettlements (overlap 0.64)', '제안: exportSettlements 예시에 파일 형식 명시']]], specMr: null },
  { n: 140, svc: 'asset', st: 'success', mr: [52, '정기 실사 API 추가', 'feature/asset-audit'], ops: ['asset.startAudit'], files: ['AssetDisposalController.java', 'AuditService.java', 'AuditMapper.xml'],
    stages: { detect: ['success', 1200, '신규 엔드포인트 1'], analyze: ['success', 4300, '영향 operation 1 / 10'], regenerate: ['success', 7200, 'LLM 1회'], gate: ['success', 29800, '통과'], 'spec-mr': ['success', 1900, '검토 #53 등록'], approve: ['success', 5400000, '승인 2/2'], publish: ['success', 3100, '카탈로그 반영 v1.7.0'] },
    gate: [['spec-lint', 'passed', null, ['통과']], ['regression', 'passed', [0.918, 0.92, 0.002, -0.01, '%'], ['평가셋 312건']], ['ambiguity', 'passed', [5, 5, 0, 0, '쌍'], ['변화 없음']]], specMr: [53, 'merged', 2, 2] },
  { n: 139, svc: 'settlement', st: 'success', mr: [75, '정산 조정 사유 코드화', 'feature/adjust-reason'], ops: ['settlement.adjustSettlement'], files: ['SettlementService.java'],
    stages: { analyze: ['success', 3900, '영향 operation 1 / 10'], approve: ['success', 3600000, '승인 2/2 (설명은 반려 후 수동 수정)'] },
    gate: [['spec-lint', 'passed', null, ['통과']], ['regression', 'passed', [0.917, 0.918, 0.001, -0.01, '%'], []], ['ambiguity', 'passed', [5, 5, 0, 0, '쌍'], []]], specMr: [76, 'merged', 2, 2] },
  { n: 138, svc: 'hr', st: 'success', mr: [210, '로깅 라이브러리 버전 업', 'chore/logback'], ops: [], files: ['build.gradle'],
    stages: { analyze: ['success', 3100, '영향 operation 0 — 엔드포인트 코드 경로 변화 없음'], regenerate: ['skipped', 0, '재생성 대상 없음 (LLM 호출 0)'], gate: ['skipped', 0, ''], 'spec-mr': ['skipped', 0, ''], approve: ['skipped', 0, ''], publish: ['skipped', 0, ''] },
    gate: [], specMr: null },
  { n: 137, svc: 'approval', st: 'failed', mr: [94, '대결자 지정 기간 검증', 'feature/delegate-period'], ops: ['approval.setDelegate'], files: ['ApprovalLineService.java', 'DelegateMapper.xml'],
    stages: { regenerate: ['success', 6900, 'LLM 1회'], gate: ['failed', 2100, '스펙 린트 실패'], 'spec-mr': ['skipped', 0, ''], approve: ['skipped', 0, ''], publish: ['skipped', 0, ''] },
    gate: [['spec-lint', 'failed', null, ['notFor[0].operationId "approval.delegateApproval" 존재하지 않음', 'examples 항목 0건 (최소 1건)']], ['regression', 'warning', null, ['린트 실패로 미실행']], ['ambiguity', 'warning', null, ['미실행']]], specMr: null },
  { n: 136, svc: 'order', st: 'success', mr: [311, '주문 이력 조회 변경자 표시', 'feature/history-actor'], ops: ['order.getOrderHistory'], files: ['OrderService.java', 'OrderHistMapper.xml'], stages: {}, gate: [['spec-lint', 'passed', null, []], ['regression', 'passed', [0.914, 0.917, 0.003, -0.01, '%'], []], ['ambiguity', 'passed', [6, 5, -1, 0, '쌍'], ['해소: order.getOrder ↔ order.getOrderHistory']]], specMr: [312, 'merged', 2, 2] },
  { n: 135, svc: 'hr', st: 'success', mr: [205, '휴가 신청 시 결재 자동 생성', 'feature/leave-approval'], ops: ['hr.requestLeave'], files: ['LeaveService.java', 'LeaveMapper.xml'], stages: {}, gate: [['spec-lint', 'passed', null, []], ['regression', 'passed', [0.902, 0.914, 0.012, -0.01, '%'], ['휴가 vs 결재 상신 오분류 감소']]], specMr: [206, 'merged', 2, 2] },
];
const AUTHORS = ['dev-a', 'dev-b', 'dev-c', 'dev-d'];
const runs = RUNS.map((r, i) => {
  const startedAt = NOW - (i * 19 + 3) * H;
  const st = stages(r.stages);
  const total = st.reduce((a, x) => a + (x.key === 'approve' ? 0 : x.durationMs), 0);
  return {
    id: `run-${r.n}`, provider: 'jenkins', job: `specroute/${r.svc}-service`, buildNumber: r.n,
    url: `https://jenkins.internal.example/job/specroute/job/${r.svc}-service/${r.n}/`, serviceId: `${r.svc}-service`,
    trigger: { type: 'merge', mrIid: r.mr[0], mrTitle: r.mr[1], sourceBranch: r.mr[2], commit: sha(`run-${r.n}`).slice(0, 8), author: AUTHORS[i % 4] },
    startedAt: iso(startedAt), durationMs: total, status: r.st, stages: st,
    affected: { files: r.files, operations: r.ops.map(ref) },
    gate: { status: r.gate.some((g) => g[1] === 'failed') ? 'failed' : r.gate.length ? 'passed' : 'passed', checks: r.gate.map(([key, status, m, det]) => ({ key, label: { 'spec-lint': '스펙 린트', regression: '평가셋 회귀', ambiguity: '모호성 증가' }[key], status, ...(m ? { metric: { before: m[0], after: m[1], delta: m[2], tolerance: m[3], unit: m[4] } } : {}), details: det })) },
    specMr: r.specMr ? { iid: r.specMr[0], url: `https://git.internal.example/demo/${r.svc}-service/-/merge_requests/${r.specMr[0]}`, status: r.specMr[1], approvals: r.specMr[2], required: r.specMr[3] } : null,
  };
});
write('pipeline-runs.json', { items: runs, total: runs.length, page: 0, size: runs.length });

// ───────────── 평가셋 ─────────────
const evalSets = profiles.map((p, i) => ({ id: `eval-${p.id}`, profileId: p.id, name: `${p.name} 평가셋`, itemCount: [312, 86, 64, 240][i], sources: [{ manual: 180, feedback: 120, import: 12 }, { manual: 60, feedback: 26, import: 0 }, { manual: 40, feedback: 4, import: 20 }, { manual: 110, feedback: 130, import: 0 }][i], lastRun: { accuracy: p.stats.accuracy, at: iso(NOW - (i + 1) * 4 * H), engineId: p.engineId } }));
write('eval-sets.json', evalSets);

const evalItems = [];
for (const p of profiles) {
  POOL[p.id].forEach(([text, target], j) => {
    evalItems.push({ id: `ev-${p.id}-${j + 1}`, setId: `eval-${p.id}`, input: text, expected: target ? target.map(ref) : [], expectNone: !target, source: j % 3 === 0 ? 'feedback' : 'manual', createdAt: iso(NOW - ri(1, 50) * D), lastResult: /결재 올리|주소 좀|결제 취소/.test(text) ? 'fail' : 'pass' });
  });
}
write('eval-items.json', { items: evalItems, total: evalItems.length, page: 0, size: evalItems.length });

const evalRuns = [];
for (const set of evalSets) {
  const base = set.lastRun.accuracy;
  for (let k = 11; k >= 0; k--) {
    const isFail = set.profileId === 'agent-tools' && k === 1;
    const acc = isFail ? 0.891 : k === 0 ? base : +(base - k * 0.0055 + rf(-0.004, 0.004)).toFixed(3);
    evalRuns.push({ id: `er-${set.profileId}-${12 - k}`, setId: set.id, engineId: set.lastRun.engineId, specVersion: `1.${Math.floor((12 - k) / 4) + 4}.${(12 - k) % 4}`, trigger: k % 3 === 0 ? 'schedule' : 'ci', ...(isFail ? { pipelineRunId: 'run-141' } : {}), at: iso(NOW - k * 2.5 * D), metrics: { accuracy: acc, top3Recall: +Math.min(0.995, acc + rf(0.03, 0.05)).toFixed(3), ambiguousPairs: isFail ? 6 : Math.max(5, 9 - Math.floor((12 - k) / 3)), p50LatencyMs: ri(230, 310), p95LatencyMs: ri(520, 780), costPer1kKrw: set.lastRun.engineId === 'jev' ? 380 : 90 }, passed: !isFail });
  }
}
write('eval-runs.json', { items: evalRuns, total: evalRuns.length, page: 0, size: evalRuns.length });

write('engine-comparison.json', {
  setId: 'eval-agent-tools', generatedAt: iso(NOW - 6 * H), sampleSize: 312,
  rows: [
    { engineId: 'jev', accuracy: 0.936, top3Recall: 0.981, p50LatencyMs: 142, p95LatencyMs: 310, costPer1kKrw: 380, sendsDataExternally: true, note: '외부 전송 — 가상 데이터로만 평가' },
    { engineId: 'karpo-31b', accuracy: 0.921, top3Recall: 0.974, p50LatencyMs: 388, p95LatencyMs: 820, costPer1kKrw: 160, sendsDataExternally: false, note: 'GPU 2장 필요' },
    { engineId: 'kanana-decide', accuracy: 0.912, top3Recall: 0.968, p50LatencyMs: 205, p95LatencyMs: 470, costPer1kKrw: 90, sendsDataExternally: false, note: '사내 적용 권장' },
    { engineId: 'llm-internal', accuracy: 0.887, top3Recall: 0.944, p50LatencyMs: 4210, p95LatencyMs: 9800, costPer1kKrw: 36000, sendsDataExternally: false, note: '요청마다 ~18K tokens 프롬프트, 확률 없음' },
    { engineId: 'embedding-bge', accuracy: 0.801, top3Recall: 0.912, p50LatencyMs: 44, p95LatencyMs: 90, costPer1kKrw: 25, sendsDataExternally: false, note: '"해당 없음" 판정 불가, 유사도 임계값 튜닝 필요' },
  ],
});

// ───────────── 보강 LLM (운영 가정: 사내 vLLM, OpenAI 호환) ─────────────
const T0 = '2026-10-01T00:00:00Z';
write('llms.json', [
  { id: 'vllm-gpt-oss', name: 'gpt-oss-120b', vendor: '사내 vLLM', baseUrl: 'http://llm-gpu-01.internal:8000/v1', model: 'gpt-oss-120b', apiKeyEnv: null, network: 'internal', temperature: 0.2, maxTokens: 4096, parallelism: 8, structuredOutput: true, note: '추론 모델 — reasoning 토큰을 감안해 max tokens 를 넉넉히', keyPresent: true, createdAt: T0, updatedAt: T0 },
  { id: 'vllm-glm', name: 'GLM-4.6 (AWQ)', vendor: '사내 vLLM', baseUrl: 'http://llm-gpu-02.internal:8000/v1', model: 'glm-4.6-awq', apiKeyEnv: null, network: 'internal', temperature: 0.2, maxTokens: 4096, parallelism: 8, structuredOutput: true, note: null, keyPresent: true, createdAt: T0, updatedAt: T0 },
  { id: 'vllm-qwen3', name: 'Qwen3', vendor: '사내 vLLM', baseUrl: 'http://llm-gpu-03.internal:8000/v1', model: 'qwen3', apiKeyEnv: null, network: 'internal', temperature: 0.2, maxTokens: 2048, parallelism: 8, structuredOutput: true, note: '평가 중', keyPresent: true, createdAt: T0, updatedAt: T0 },
]);

// ───────────── 설정 ─────────────
write('settings.json', {
  decisionEngine: { activeEngineId: 'jev', allowProfileOverride: true, multiSelectMode: 'independent' },
  enrichment: { activeLlmId: 'vllm-gpt-oss', promptVersion: 'hint-v3', bulkApproveMin: 0.8 },
  thresholds: { tag: 0.55, operation: 0.65, ambiguityGap: 0.15 },
  costModel: { llmInputKrwPer1M: 300, llmOutputKrwPer1M: 1200, decisionKrwPer1kCalls: 0.5 },
  externalPolicy: { allowExternal: true, allowedDataClasses: ['synthetic', 'public'], requireMasking: true },
  masking: {
    applyTo: 'external-only',
    rules: [
      { id: 'rrn', name: '주민등록번호', pattern: '\\d{6}-?[1-4]\\d{6}', replacement: '[RRN]', enabled: true, sample: '900101-1234567' },
      { id: 'phone', name: '휴대전화번호', pattern: '01[016789]-?\\d{3,4}-?\\d{4}', replacement: '[PHONE]', enabled: true, sample: '010-1234-5678' },
      { id: 'email', name: '이메일', pattern: '[\\w.+-]+@[\\w-]+\\.[\\w.]+', replacement: '[EMAIL]', enabled: true, sample: 'user@example.com' },
      { id: 'empno', name: '사번', pattern: 'EMP-\\d{6}', replacement: '[EMP_NO]', enabled: true, sample: 'EMP-104233' },
      { id: 'card', name: '카드번호', pattern: '\\d{4}-?\\d{4}-?\\d{4}-?\\d{4}', replacement: '[CARD]', enabled: true, sample: '1234-5678-9012-3456' },
      { id: 'account', name: '계좌번호', pattern: '\\d{3}-\\d{2,6}-\\d{2,6}(-\\d{1,3})?', replacement: '[ACCOUNT]', enabled: false, sample: '110-123-456789' },
    ],
  },
  roles: [
    { id: 'admin', name: '관리자', description: '전체 설정, 엔진 교체, 외부 엔진 사용 승인', members: 2, permissions: ['catalog.read', 'catalog.write', 'enrichment.approve', 'profile.write', 'route.feedback', 'eval.write', 'pipeline.approve', 'settings.write', 'engine.external'] },
    { id: 'api-owner', name: 'API 오너', description: '담당 서비스 명세 보강·힌트 갱신 승인', members: 9, permissions: ['catalog.read', 'catalog.write', 'enrichment.approve', 'eval.write', 'pipeline.approve'] },
    { id: 'operator', name: '운영자', description: '이관 큐 처리, 정답 지정(피드백)', members: 14, permissions: ['catalog.read', 'route.feedback'] },
    { id: 'profile-manager', name: '프로파일 관리자', description: '활용 프로파일 생성·수정, 평가셋 관리', members: 4, permissions: ['catalog.read', 'profile.write', 'eval.write', 'route.feedback'] },
    { id: 'viewer', name: '조회자', description: '대시보드·카탈로그 조회', members: 63, permissions: ['catalog.read'] },
  ],
});

// ───────────── 홈/개요 ─────────────
const qAll = Math.round(operations.reduce((a, o) => a + o.quality, 0) / operations.length);
const qbAll = Math.round(operations.reduce((a, o) => a + o.qualityBefore, 0) / operations.length);
const llmTokens = lc * 2950;
write('overview.json', {
  generatedAt: iso(NOW),
  kpis: { services: services.length, operations: operations.length, avgQuality: qAll, avgQualityBefore: qbAll, requests7d: 12480, autoRate: 0.857, handoffRate: 0.112, noneRate: 0.031 },
  activeEngine: { id: 'jev', sendsDataExternally: true },
  profileThroughput: profiles.map((p) => ({ profileId: p.id, name: p.name, requests7d: p.stats.requests7d, autoRate: p.stats.autoRate })),
  daily: daily30,
  cost: {
    decisionCalls30d: dc, llmCalls30d: lc, llmTokens30d: llmTokens,
    actualCostKrw: Math.round(dc * 0.38 + llmTokens * 0.002),
    llmOnlyEstimateKrw: Math.round(req30 * 18000 * 0.002),
    assumption: '판단 모델 ₩0.38/호출, 사내 LLM GPU 환산 ₩2/1K tokens, LLM 직접 라우팅 시 요청당 약 18K tokens(전체 operation 명세 포함) 가정. 모든 수치는 가상 데이터.',
  },
  recentPipelines: runs.slice(0, 5).map((r) => ({ id: r.id, buildNumber: r.buildNumber, serviceId: r.serviceId, mrTitle: r.trigger.mrTitle, status: r.status, startedAt: r.startedAt, affectedOperations: r.affected.operations.length })),
});

console.log(`\n✓ ${operations.length} operations, ${services.length} services → ${path.relative(process.cwd(), OUT)}`);
