import CommerceShell from '@/app/_components/commerce/CommerceShell';
import CartCheckout from '@/app/_components/commerce/CartCheckout';

export default function CartPage() {
  return <CommerceShell title="Giỏ hàng của bạn" description="Kiểm tra sản phẩm, áp dụng mã giảm giá và tạo đơn thanh toán." nextPath="/gio-hang" headingIcon="cart"><CartCheckout /></CommerceShell>;
}
