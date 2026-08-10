DEPARTMENTS = [
    {"code": 1, "name": "Agriculture, Dairy Development, Animal Husbandry and Fisheries Department"},
    {"code": 2, "name": "Co-operation, Textiles and Marketing Department"},
    {"code": 3, "name": "Skill Development and Entrepreneurship Department"},
    {"code": 4, "name": "Environment Department"},
    {"code": 5, "name": "Finance Department"},
    {"code": 6, "name": "Food, Civil Supplies and Consumer Protection Department"},
    {"code": 7, "name": "General Administration Department"},
    {"code": 8, "name": "Higher and Technical Education Department"},
    {"code": 9, "name": "Housing Department"},
    {"code": 10, "name": "Industries, Energy and Labour Department"},
    {"code": 11, "name": "Electronics, Information Technology and Artificial Intelligence Department"},
    {"code": 12, "name": "Law and Judiciary Department"},
    {"code": 13, "name": "Medical Education and Drugs Department"},
    {"code": 14, "name": "Minorities Development Department"},
    {"code": 15, "name": "Parliamentary Affairs Department"},
    {"code": 16, "name": "Planning Department"},
    {"code": 17, "name": "Public Health Department"},
    {"code": 18, "name": "Public Works Department"},
    {"code": 19, "name": "Revenue and Forest Department"},
    {"code": 20, "name": "Rural Development Department"},
    {"code": 21, "name": "School Education and Sports Department"},
    {"code": 22, "name": "Social Justice and Special Assistance Department"},
    {"code": 23, "name": "Tourism and Cultural Affairs Department"},
    {"code": 24, "name": "Tribal Development Department"},
    {"code": 25, "name": "Urban Development Department"},
    {"code": 26, "name": "Soil & Water Conservation Department"},
    {"code": 27, "name": "Water Resources Department"},
    {"code": 28, "name": "Water Supply and Sanitation Department"},
    {"code": 29, "name": "Home Department"},
    {"code": 30, "name": "Women and Child Development Department"},
    {"code": 33, "name": "Marathi Language Department"},
    {"code": 34, "name": "Other Backward Bahujan Welfare Department"},
    {"code": 35, "name": "Persons with Disabilities Welfare Department"},
]

import re

DEPARTMENTS_BY_LOWERCASE_NAME = [
    {
        "code": d["code"],
        "lowercase_name": re.sub(r'\s+', ' ', d["name"]).lower()
    }
    for d in DEPARTMENTS
]

def get_department_code_from_name(name: str):
    if not name:
        return None
        
    normalized_name = re.sub(r'\s+', ' ', name).strip().lower()
    if not normalized_name:
        return None
        
    # Exact match first
    for dept in DEPARTMENTS_BY_LOWERCASE_NAME:
        if dept["lowercase_name"] == normalized_name:
            return dept["code"]
            
    # Substring match next
    for dept in DEPARTMENTS_BY_LOWERCASE_NAME:
        if dept["lowercase_name"] in normalized_name or normalized_name in dept["lowercase_name"]:
            return dept["code"]
            
    return None
