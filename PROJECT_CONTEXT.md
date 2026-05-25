# Smart Warehouse 3D - Khái Quát Dự Án (Project Context)

Dự án này là một ứng dụng Web trực quan hoá và mô phỏng kho hàng 3D thông minh, được xây dựng trên nền tảng **Three.js** kết hợp với HTML, CSS và JavaScript thuần (Vanilla JS Server-less module). 

Ứng dụng phục vụ việc quản lý không gian kho bãi, theo dõi hàng hoá, tối ưu hoá lộ trình lấy hàng (Pathfinding & TSP), cũng như tự chỉnh sửa không gian kho (Map Editor).

## 1. Cấu trúc thư mục cốt lõi
- `index.html`: Trang chủ của ứng dụng, chứa cấu trúc UI (Top bar, Sidebar, Route Planner, Map Editor Panel, Mini-map).
- `css/style.css`: Giao diện ứng dụng với phong cách Glassmorphism (hiệu ứng kính mờ), chia lưới flex/grid, tổ chức các component điều khiển độc lập và animate toast notifications.
- `src/main.js`: Đây là linh hồn của ứng dụng. Quản lý Life-cycle 3D scene, tương tác Raycasting, Map Editor, UI Sync và xử lý Render Loop.
- `src/pathfinding.js`: Các thuật toán phục vụ tối ưu và tìm đường vận hành (A*, RDP, TSP Nearest Neighbour, 2-Opt).
- `src/utils.js`: Công cụ hỗ trợ tạo Texture 3D (Text Sprites) và tính toán hình học.
- `data/database.json`: Cấu trúc Database lưu trữ logic thông tin Kệ hàng (Racks), Loại kệ (Rack Types) và Hàng hóa (Inventory/Pallets).
- `data/mapData.json`: Metadata chung cấu hình ban đầu (kích thước sàn kho, thông số zone, đường đi mẫu của Robot).

## 2. Kiến trúc 3D & Tối ưu hoá (Three.js)
Để ứng dụng có thể mượt mà khi render tới hàng ngàn kệ và chục ngàn kiện hàng:
- **`THREE.InstancedMesh`**: Thay vì tạo từng Mesh riêng biệt cho kệ, pallet, hay các trụ cột, ứng dụng ghép toàn bộ chúng vào các InstancedMesh (sử dụng ma trận - `setMatrixAt`). Việc này chuyển từ hàng chục ngàn thao tác Draw-call xuống thành 1 thao tác duy nhất.
- **Phong cách Raycasting nhẹ**: Khởi tạo biến `proxies` là các mesh vô hình dạng khối hộp đơn giản bao bọc chung các kệ để dùng vào việc bắt sự kiện Click / Chuột, thay vì kiểm tra va chạm trên mô hình kệ chi tiết phức tạp.
- **Minimap trên Canvas 2D**: Sơ đồ thu nhỏ lưới tổ ong 2d không đồng bộ trực tiếp với camera 3D mà tự động tính toán Render qua Canvas 2D theo tần suất FPS cố định `frameCount % 6 === 0` để giảm tải GPU.

## 3. Hệ thống Thuật toán Tìm đường (Pathfinding) 
- **Lưới chướng ngại vật (Occupancy Grid)**: Trước khi tìm đường, `occupancy` mảng 1 chiều sẽ chuyển đổi kích thước thực (World Coordinate Space) thành lưới phân giải thấp để loại bỏ các vùng kệ.
- **Routing Module**:
  - `nearestFree`: Tìm kiếm điểm thoáng (lối đi) gần nhất so với toạ độ mục tiêu yêu cầu.
  - `astar`: Sử dụng thuật toán A* cơ bản với Heuristic tối ưu trên Grid để tìm đường đi ngắn nhất giữa hai điểm trong đường dạo.
  - `rdp`: Thuật toán rút gọn Ramer–Douglas–Peucker nhằm bẻ mượt các đường vuông của Grid thành đường cong đa điểm tự nhiên cho animation.
  - `tspNN` & `twoOpt`: Chạy Traveling Salesperson Problem để sắp xếp các điểm lộ trình thành vòng lấy hàng ngắn nhất.

## 4. Map Editor (Trình vẽ bản đồ)
Đây là công cụ Runtime chạy trực tiếp để điều chỉnh trực quan Layout 3D của bản đồ mà không cần sửa JSON.
- **Cơ chế hoạt động**: Khi ở chế độ Edit, một lưới hiển thị bóng ma (`GhostMesh`) di chuột theo sàn (`FloorPlane`).
- Mảng dữ liệu Map chính (biến `db.racks`) sẽ được splice (cắt) và push (thêm) tương ứng mỗi khi user nhấp chuột.
- Editor có thể thay đổi thiết lập: Loại Kệ (Standard, Tall, Wide, Compact), Phân khu (Khu A, B, C) và Góc độ để tạo thành đa dạng kiến trúc.
- Hỗ trợ xuất trực tiếp ra cấu trúc Database dưới định dạng `database.json`.

## 5. Tích hợp Quản lý giao diện (States) 
Biến quản lý luồng hiện trạng như `routeSelMode`, `editMode` tương tác chập chéo. File `main.js` chịu trách nhiệm đồng bộ trạng thái mô hình nội bộ với DOM (như `syncEditorStats`) ngay tại thời điểm thao tác. Lỗi TDZ (Temporal Dead Zone) tiềm ẩn đã được khắc phục để cho phép tải lên toàn bộ thông số Layout JSON một cách an toàn nhất.
